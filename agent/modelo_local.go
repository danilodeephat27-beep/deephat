package main

import (
	"archive/zip"
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DeepHat-V1-7B no PC: o agente baixa uma vez o GGUF de 4 bits e o llama.cpp,
// e só carrega o servidor local quando chega um pedido chat_local. Depois de
// alguns minutos sem uso, o servidor é encerrado para economizar memória.
const (
	nomeModeloLocal      = "DeepHat-V1-7B"
	arquivoModeloLocal   = "deephat-v1-7b-Q4_K_M.gguf"
	urlModeloLocalPadrao = "https://huggingface.co/KikoCis/DeepHat-V1-7B-GGUF/resolve/main/deephat-v1-7b-Q4_K_M.gguf?download=true"
	urlReleasesLlama     = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=25"
	limiteRespostaLocal  = 8 << 20
)

type StatusLocalModelo struct {
	Estado       string `json:"estado"`
	Pronto       bool   `json:"pronto"`
	Baixado      bool   `json:"baixado"`
	Modelo       string `json:"modelo"`
	Mensagem     string `json:"mensagem"`
	Progresso    int    `json:"progresso"`
	BaixadoBytes int64  `json:"baixadoBytes"`
	TotalBytes   int64  `json:"totalBytes"`
	Porta        int    `json:"porta"`
}

type GerenciadorLocal struct {
	cfg    *Config
	logger *log.Logger

	pasta           string
	caminhoModelo   string
	caminhoServidor string
	urlModelo       string
	urlReleases     string
	ocioso          time.Duration
	ctxTamanho      int
	threads         int
	timeoutInicio   time.Duration

	mu           sync.Mutex
	status       StatusLocalModelo
	preparando   bool
	cancelarPrep context.CancelFunc
	cmd          *exec.Cmd
	serverURL    string
	porta        int
	modelID      string
	idleTimer    *time.Timer
	parado       bool

	// Serializa a partida/parada do llama-server, para dois pedidos ao mesmo
	// tempo não subirem dois processos.
	startMu sync.Mutex

	// Avisa o loop de poll para mandar o status novo ao servidor na hora
	// (carregou, baixou um pedaço, descarregou por ociosidade).
	notificar func()
}

func novoGerenciadorLocal(cfg *Config, logger *log.Logger) *GerenciadorLocal {
	if logger == nil {
		logger = log.New(io.Discard, "", 0)
	}
	pasta := strings.TrimSpace(cfg.ModeloLocalPasta)
	if pasta == "" {
		base := strings.TrimSpace(filepath.Dir(cfg.ArquivoLog))
		if base == "" || base == "." {
			if cache, err := os.UserCacheDir(); err == nil {
				base = filepath.Join(cache, "DeepHatAgent")
			} else {
				base = "."
			}
		}
		pasta = filepath.Join(base, "modelos")
	}
	if v := strings.TrimSpace(os.Getenv("DEEPHAT_LOCAL_MODEL_DIR")); v != "" {
		pasta = v
	}
	if abs, err := filepath.Abs(pasta); err == nil {
		pasta = abs
	}

	caminhoModelo := filepath.Join(pasta, arquivoModeloLocal)
	if v := strings.TrimSpace(os.Getenv("DEEPHAT_LOCAL_MODEL_PATH")); v != "" {
		caminhoModelo = v
	}
	nomeServidor := "llama-server"
	if runtime.GOOS == "windows" {
		nomeServidor = "llama-server.exe"
	}
	caminhoServidor := filepath.Join(pasta, "llama", nomeServidor)
	if v := strings.TrimSpace(os.Getenv("DEEPHAT_LOCAL_LLAMA_SERVER")); v != "" {
		caminhoServidor = v
	}
	urlModelo := urlModeloLocalPadrao
	if v := strings.TrimSpace(os.Getenv("DEEPHAT_LOCAL_MODEL_URL")); v != "" {
		urlModelo = v
	}
	urlRel := urlReleasesLlama
	if v := strings.TrimSpace(os.Getenv("DEEPHAT_LOCAL_LLAMA_RELEASES_URL")); v != "" {
		urlRel = v
	}

	minutosOcioso := cfg.ModeloLocalIdleMinutos
	if minutosOcioso <= 0 {
		minutosOcioso = 10
	}
	if v, ok := inteiroAmbiente("DEEPHAT_LOCAL_IDLE_MINUTES"); ok && v > 0 {
		minutosOcioso = v
	}
	if minutosOcioso < 1 {
		minutosOcioso = 1
	}
	if minutosOcioso > 240 {
		minutosOcioso = 240
	}
	ocioso := time.Duration(minutosOcioso) * time.Minute
	if v, ok := inteiroAmbiente("DEEPHAT_LOCAL_IDLE_SECONDS"); ok && v > 0 {
		ocioso = time.Duration(v) * time.Second
	}

	ctxTamanho := cfg.ModeloLocalContexto
	if ctxTamanho <= 0 {
		ctxTamanho = 8192
	}
	if v, ok := inteiroAmbiente("DEEPHAT_LOCAL_CONTEXT"); ok && v > 0 {
		ctxTamanho = v
	}
	if ctxTamanho < 2048 {
		ctxTamanho = 2048
	}
	if ctxTamanho > 32768 {
		ctxTamanho = 32768
	}

	threads := runtime.NumCPU() / 2
	if threads < 1 {
		threads = 1
	}
	if threads > 8 {
		threads = 8
	}
	if v, ok := inteiroAmbiente("DEEPHAT_LOCAL_THREADS"); ok && v > 0 {
		threads = v
	}
	if threads > 64 {
		threads = 64
	}

	segundosInicio := 180
	if v, ok := inteiroAmbiente("DEEPHAT_LOCAL_START_TIMEOUT_SECONDS"); ok && v > 0 {
		segundosInicio = v
	}
	if segundosInicio < 10 {
		segundosInicio = 10
	}
	if segundosInicio > 1800 {
		segundosInicio = 1800
	}

	g := &GerenciadorLocal{
		cfg:             cfg,
		logger:          logger,
		pasta:           pasta,
		caminhoModelo:   caminhoModelo,
		caminhoServidor: caminhoServidor,
		urlModelo:       urlModelo,
		urlReleases:     urlRel,
		ocioso:          ocioso,
		ctxTamanho:      ctxTamanho,
		threads:         threads,
		timeoutInicio:   time.Duration(segundosInicio) * time.Second,
	}
	g.status = StatusLocalModelo{
		Estado:   "nao_baixado",
		Modelo:   nomeModeloLocal,
		Mensagem: "modelo ainda não baixado; será baixado ao ativar a opção no site",
	}
	if g.arquivosProntos() {
		g.status.Estado = "ocioso"
		g.status.Baixado = true
		g.status.Mensagem = "modelo baixado; carrega no primeiro pedido"
		g.status.Progresso = 100
	}
	return g
}

func (g *GerenciadorLocal) arquivosProntos() bool {
	return arquivoRegular(g.caminhoModelo) && arquivoRegular(g.caminhoServidor)
}

func arquivoRegular(caminho string) bool {
	info, err := os.Stat(caminho)
	return err == nil && !info.IsDir() && info.Size() > 0
}

func (g *GerenciadorLocal) statusAtual() StatusLocalModelo {
	g.mu.Lock()
	defer g.mu.Unlock()
	s := g.status
	s.Modelo = nomeModeloLocal
	if s.Mensagem == "" {
		if g.arquivosProntos() {
			s.Baixado = true
		}
	}
	return s
}

func (g *GerenciadorLocal) definirNotificador(fn func()) {
	g.notificar = fn
}

func (g *GerenciadorLocal) avisarMudanca() {
	if g.notificar != nil {
		g.notificar()
	}
}

func (g *GerenciadorLocal) definirErro(mensagem string) {
	g.mu.Lock()
	g.status.Estado = "erro"
	g.status.Pronto = false
	g.status.Mensagem = resumir(mensagem, 240)
	g.mu.Unlock()
	g.avisarMudanca()
}

func (g *GerenciadorLocal) preparar() StatusLocalModelo {
	g.mu.Lock()
	if g.parado || g.preparando {
		s := g.status
		g.mu.Unlock()
		return s
	}
	if g.cmd != nil || g.status.Pronto {
		s := g.status
		g.mu.Unlock()
		return s
	}
	if g.arquivosProntos() {
		g.status.Baixado = true
		if g.status.Estado == "nao_baixado" || g.status.Estado == "erro" {
			g.status.Estado = "ocioso"
			g.status.Mensagem = "modelo baixado; carrega no primeiro pedido"
		}
		g.status.Progresso = 100
		s := g.status
		g.mu.Unlock()
		return s
	}
	g.preparando = true
	ctx, cancelar := context.WithCancel(context.Background())
	g.cancelarPrep = cancelar
	g.status.Pronto = false
	g.status.Baixado = false
	if !arquivoRegular(g.caminhoModelo) {
		g.status.Estado = "baixando"
		g.status.Mensagem = "baixando o DeepHat-V1-7B em GGUF de 4 bits (cerca de 4,7 GB)..."
	} else {
		g.status.Estado = "preparando"
		g.status.Mensagem = "baixando o servidor llama.cpp (cerca de 30 MB)..."
	}
	s := g.status
	g.mu.Unlock()
	g.avisarMudanca()

	go g.executarPreparo(ctx)
	return s
}

func (g *GerenciadorLocal) executarPreparo(ctx context.Context) {
	falhou := func(err error) {
		if ctx.Err() != nil {
			return
		}
		mensagem := err.Error()
		g.definirErro(mensagem)
		g.logger.Printf("DeepHat-V1-7B: preparo falhou: %s", resumir(mensagem, 400))
	}
	defer func() {
		g.mu.Lock()
		g.preparando = false
		g.cancelarPrep = nil
		g.mu.Unlock()
	}()

	if !arquivoRegular(g.caminhoModelo) {
		var ultimoAviso time.Time
		if err := g.baixarArquivo(ctx, g.urlModelo, g.caminhoModelo, func(baixado, total int64) {
			g.mu.Lock()
			g.status.Estado = "baixando"
			g.status.BaixadoBytes = baixado
			if total > 0 {
				g.status.TotalBytes = total
				pct := int(baixado * 100 / total)
				if pct > 99 && baixado < total {
					pct = 99
				}
				g.status.Progresso = pct
				g.status.Mensagem = fmt.Sprintf("baixando o DeepHat-V1-7B em GGUF de 4 bits (%d%% de %s)...", pct, formatarBytes(total))
			} else {
				g.status.Mensagem = fmt.Sprintf("baixando o DeepHat-V1-7B em GGUF de 4 bits (%s)...", formatarBytes(baixado))
			}
			g.mu.Unlock()
			// Atualiza o progresso no site a cada 2 s, sem inundar o poll.
			if time.Since(ultimoAviso) >= 2*time.Second {
				ultimoAviso = time.Now()
				g.avisarMudanca()
			}
		}); err != nil {
			falhou(fmt.Errorf("download do DeepHat-V1-7B falhou: %w", err))
			return
		}
	}

	if !arquivoRegular(g.caminhoServidor) {
		g.mu.Lock()
		g.status.Estado = "preparando"
		g.status.Mensagem = "baixando o servidor llama.cpp (cerca de 30 MB)..."
		g.mu.Unlock()
		g.avisarMudanca()
		if err := g.instalarLlama(ctx); err != nil {
			falhou(fmt.Errorf("preparo do llama.cpp falhou: %w", err))
			return
		}
	}

	if ctx.Err() != nil {
		return
	}
	if !g.arquivosProntos() {
		falhou(errors.New("os arquivos do modelo local não ficaram prontos"))
		return
	}
	g.mu.Lock()
	if g.parado {
		g.mu.Unlock()
		return
	}
	g.status.Estado = "ocioso"
	g.status.Baixado = true
	g.status.Pronto = false
	g.status.Progresso = 100
	g.status.Mensagem = "modelo baixado; carrega no primeiro pedido"
	g.mu.Unlock()
	g.avisarMudanca()
	g.logger.Printf("DeepHat-V1-7B pronto no PC (modelo e llama.cpp baixados). Carrega no primeiro pedido.")
}

func formatarBytes(n int64) string {
	if n <= 0 {
		return "0 MB"
	}
	const gb = 1024 * 1024 * 1024
	if n >= gb {
		return fmt.Sprintf("%.2f GB", float64(n)/float64(gb))
	}
	return fmt.Sprintf("%.0f MB", float64(n)/float64(1024*1024))
}

// baixarArquivo baixa para <destino>.part e só renomeia quando termina.
// Se já existe um .part, tenta continuar de onde parou (Range).
func (g *GerenciadorLocal) baixarArquivo(ctx context.Context, url, destino string, progresso func(baixado, total int64)) error {
	if err := os.MkdirAll(filepath.Dir(destino), 0o755); err != nil {
		return fmt.Errorf("não consegui criar a pasta %s: %w", filepath.Dir(destino), err)
	}
	parte := destino + ".part"
	var inicio int64
	if info, err := os.Stat(parte); err == nil && !info.IsDir() {
		inicio = info.Size()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "DeepHatAgent-Agente/"+versaoAgente)
	if inicio > 0 {
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-", inicio))
	}
	cliente := &http.Client{Timeout: 0}
	resp, err := cliente.Do(req)
	if err != nil {
		return fmt.Errorf("falha de rede: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		detalhe, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, resumir(string(detalhe), 200))
	}
	if resp.StatusCode == http.StatusOK {
		// O servidor mandou o arquivo inteiro: recomeça do zero.
		inicio = 0
	}
	total := resp.ContentLength
	if inicio > 0 && total > 0 {
		total += inicio
	}
	if total <= 0 {
		total = 0
	}

	arquivo, err := os.OpenFile(parte, os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return fmt.Errorf("não consegui abrir %s: %w", parte, err)
	}
	if inicio == 0 {
		if err := arquivo.Truncate(0); err != nil {
			arquivo.Close()
			return err
		}
	}
	if _, err := arquivo.Seek(inicio, io.SeekStart); err != nil {
		arquivo.Close()
		return err
	}

	baixado := inicio
	if progresso != nil {
		progresso(baixado, total)
	}
	buf := make([]byte, 256*1024)
	ultimoAviso := time.Now()
	for {
		n, lerErr := resp.Body.Read(buf)
		if n > 0 {
			if _, err := arquivo.Write(buf[:n]); err != nil {
				arquivo.Close()
				return fmt.Errorf("falha ao gravar o download: %w", err)
			}
			baixado += int64(n)
			if progresso != nil && (time.Since(ultimoAviso) >= 500*time.Millisecond) {
				progresso(baixado, total)
				ultimoAviso = time.Now()
			}
		}
		if lerErr != nil {
			if lerErr == io.EOF {
				break
			}
			arquivo.Close()
			if ctx.Err() != nil {
				return ctx.Err()
			}
			return fmt.Errorf("download interrompido: %w", lerErr)
		}
		if ctx.Err() != nil {
			arquivo.Close()
			return ctx.Err()
		}
	}
	if err := arquivo.Close(); err != nil {
		return err
	}
	if progresso != nil {
		progresso(baixado, total)
	}
	if total > 0 && baixado < total {
		return fmt.Errorf("download incompleto (%s de %s); o agente tenta continuar depois", formatarBytes(baixado), formatarBytes(total))
	}
	if err := os.Rename(parte, destino); err != nil {
		return fmt.Errorf("não consegui finalizar o arquivo do modelo: %w", err)
	}
	return nil
}

type releaseLlama struct {
	Assets []struct {
		Name               string `json:"name"`
		BrowserDownloadURL string `json:"browser_download_url"`
	} `json:"assets"`
}

var padraoAssetLlama = regexp.MustCompile(`^llama-.*-bin-win-cpu-x64\.zip$`)

func escolherAssetLlama(releases []releaseLlama) (nome, url string) {
	for _, rel := range releases {
		for _, a := range rel.Assets {
			if padraoAssetLlama.MatchString(a.Name) && a.BrowserDownloadURL != "" {
				return a.Name, a.BrowserDownloadURL
			}
		}
	}
	return "", ""
}

func (g *GerenciadorLocal) instalarLlama(ctx context.Context) error {
	if arquivoRegular(g.caminhoServidor) {
		return nil
	}
	if runtime.GOOS != "windows" {
		return errors.New("o download automático do llama.cpp é feito no Windows; defina DEEPHAT_LOCAL_LLAMA_SERVER para usar outro executável")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.urlReleases, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "DeepHatAgent-Agente/"+versaoAgente)
	req.Header.Set("Accept", "application/vnd.github+json")
	resp, err := (&http.Client{Timeout: 30 * time.Second}).Do(req)
	if err != nil {
		return fmt.Errorf("não consegui consultar as versões do llama.cpp: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		detalhe, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return fmt.Errorf("GitHub respondeu HTTP %d ao listar o llama.cpp: %s", resp.StatusCode, resumir(string(detalhe), 160))
	}
	var releases []releaseLlama
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&releases); err != nil {
		return fmt.Errorf("resposta inválida do GitHub: %w", err)
	}
	nome, url := escolherAssetLlama(releases)
	if url == "" {
		return errors.New("não achei o pacote do llama.cpp para Windows x64 nas versões do GitHub")
	}
	zipPath := filepath.Join(g.pasta, "llama.zip")
	if err := g.baixarArquivo(ctx, url, zipPath, nil); err != nil {
		return fmt.Errorf("download de %s falhou: %w", nome, err)
	}
	defer os.Remove(zipPath)
	dir := filepath.Join(g.pasta, "llama")
	encontrado, err := extrairZip(zipPath, dir, "llama-server.exe")
	if err != nil {
		return err
	}
	if encontrado != g.caminhoServidor {
		g.mu.Lock()
		g.caminhoServidor = encontrado
		g.mu.Unlock()
	}
	return nil
}

// extrairZip extrai o zip com segurança (sem caminhos com ".." nem absolutos)
// e devolve o caminho do executável procurado.
func extrairZip(zipPath, destino, executavel string) (string, error) {
	leitor, err := zip.OpenReader(zipPath)
	if err != nil {
		return "", fmt.Errorf("zip inválido do llama.cpp: %w", err)
	}
	defer leitor.Close()
	if err := os.MkdirAll(destino, 0o755); err != nil {
		return "", err
	}
	encontrado := ""
	var total int64
	for _, f := range leitor.File {
		nome := filepath.Clean(filepath.FromSlash(f.Name))
		if nome == "." || strings.HasPrefix(nome, "..") || filepath.IsAbs(nome) {
			continue
		}
		alvo := filepath.Join(destino, nome)
		if !strings.HasPrefix(alvo, filepath.Clean(destino)+string(os.PathSeparator)) && alvo != filepath.Clean(destino) {
			continue
		}
		if f.FileInfo().IsDir() {
			_ = os.MkdirAll(alvo, 0o755)
			continue
		}
		if f.UncompressedSize64 > 600<<20 || total+int64(f.UncompressedSize64) > 600<<20 {
			return "", errors.New("zip do llama.cpp grande demais")
		}
		total += int64(f.UncompressedSize64)
		if err := os.MkdirAll(filepath.Dir(alvo), 0o755); err != nil {
			return "", err
		}
		origem, err := f.Open()
		if err != nil {
			return "", err
		}
		modo := os.FileMode(0o644)
		if strings.HasSuffix(strings.ToLower(nome), ".exe") || strings.HasSuffix(strings.ToLower(nome), ".dll") {
			modo = 0o755
		}
		saida, err := os.OpenFile(alvo, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, modo)
		if err != nil {
			origem.Close()
			return "", err
		}
		_, copiaErr := io.Copy(saida, io.LimitReader(origem, 600<<20))
		origem.Close()
		saida.Close()
		if copiaErr != nil {
			return "", copiaErr
		}
		if strings.EqualFold(filepath.Base(nome), executavel) && encontrado == "" {
			encontrado = alvo
		}
	}
	if encontrado == "" {
		return "", fmt.Errorf("o pacote do llama.cpp não trouxe %s", executavel)
	}
	return encontrado, nil
}

func portaLocalLivre() (int, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port, nil
}

func (g *GerenciadorLocal) processoAtual(cmd *exec.Cmd) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.cmd == cmd
}

func (g *GerenciadorLocal) verificarSaude(ctx context.Context, healthURL string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, healthURL, nil)
	if err != nil {
		return err
	}
	resp, err := (&http.Client{Timeout: 1500 * time.Millisecond}).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("health HTTP %d", resp.StatusCode)
	}
	return nil
}

func ultimaLinhaLog(caminho string) string {
	arquivo, err := os.Open(caminho)
	if err != nil {
		return ""
	}
	defer arquivo.Close()
	var ultima string
	leitor := bufio.NewScanner(arquivo)
	leitor.Buffer(make([]byte, 4096), 256*1024)
	for leitor.Scan() {
		if t := strings.TrimSpace(leitor.Text()); t != "" {
			ultima = t
		}
	}
	return resumir(ultima, 160)
}

func (g *GerenciadorLocal) agendarOciosidadeLocked() {
	if g.idleTimer != nil {
		g.idleTimer.Stop()
		g.idleTimer = nil
	}
	if g.ocioso <= 0 || g.cmd == nil || g.parado {
		return
	}
	g.idleTimer = time.AfterFunc(g.ocioso, func() {
		g.logger.Printf("DeepHat-V1-7B: sem pedidos há %s; descarregando o modelo para economizar memória.", g.ocioso)
		g.pararServidor("ocioso", "modelo descarregado para economizar memória; carrega no próximo pedido")
	})
}

func (g *GerenciadorLocal) resetarOciosidade() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.cmd != nil && !g.parado {
		g.agendarOciosidadeLocked()
	}
}

func (g *GerenciadorLocal) pararServidor(estado, mensagem string) {
	g.mu.Lock()
	if g.idleTimer != nil {
		g.idleTimer.Stop()
		g.idleTimer = nil
	}
	cmd := g.cmd
	g.cmd = nil
	g.serverURL = ""
	g.porta = 0
	g.modelID = ""
	g.status.Pronto = false
	g.status.Porta = 0
	g.status.Baixado = g.arquivosProntos()
	if g.status.Baixado {
		if estado != "" {
			g.status.Estado = estado
		}
		if mensagem != "" {
			g.status.Mensagem = mensagem
		}
	}
	g.mu.Unlock()
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
	g.avisarMudanca()
}

func (g *GerenciadorLocal) observarProcesso(cmd *exec.Cmd, arquivoLog *os.File) {
	err := cmd.Wait()
	if arquivoLog != nil {
		_ = arquivoLog.Close()
	}
	g.mu.Lock()
	if g.cmd == cmd {
		g.cmd = nil
		g.serverURL = ""
		g.porta = 0
		g.modelID = ""
		g.status.Pronto = false
		g.status.Porta = 0
		if !g.parado && g.status.Baixado {
			motivo := "o servidor local do modelo encerrou"
			if err != nil {
				motivo = fmt.Sprintf("o servidor local do modelo encerrou (%v)", err)
			}
			g.status.Estado = "erro"
			g.status.Mensagem = resumir(motivo, 240)
		}
	}
	g.mu.Unlock()
	g.avisarMudanca()
}

func (g *GerenciadorLocal) garantirServidor(ctx context.Context) error {
	g.startMu.Lock()
	defer g.startMu.Unlock()

	g.mu.Lock()
	if g.parado {
		g.mu.Unlock()
		return errors.New("o agente está encerrando")
	}
	if g.cmd != nil && g.serverURL != "" {
		base := g.serverURL
		pronto := g.status.Pronto
		g.mu.Unlock()
		if pronto || g.verificarSaude(ctx, base+"/health") == nil {
			g.mu.Lock()
			if g.cmd != nil {
				g.status.Pronto = true
				g.status.Estado = "pronto"
				g.status.Mensagem = "modelo carregado no PC"
				g.agendarOciosidadeLocked()
				g.mu.Unlock()
				g.avisarMudanca()
				return nil
			}
			g.mu.Unlock()
		} else {
			g.pararServidor("carregando", "reiniciando o modelo local...")
		}
	} else {
		g.mu.Unlock()
	}

	if !g.arquivosProntos() {
		g.preparar()
		return errors.New("o DeepHat-V1-7B ainda não está baixado no PC; o download foi iniciado, tente de novo quando terminar")
	}

	if err := os.MkdirAll(g.pasta, 0o755); err != nil {
		return fmt.Errorf("não consegui criar a pasta do modelo local %s: %w", g.pasta, err)
	}
	porta, err := portaLocalLivre()
	if err != nil {
		return fmt.Errorf("não achei uma porta local livre: %w", err)
	}
	args := []string{
		"-m", g.caminhoModelo,
		"--host", "127.0.0.1",
		"--port", strconv.Itoa(porta),
		"-c", strconv.Itoa(g.ctxTamanho),
		"-t", strconv.Itoa(g.threads),
		"--parallel", "1",
	}
	cmd := exec.CommandContext(context.Background(), g.caminhoServidor, args...)
	cmd.Dir = g.pasta
	prepararProcesso(cmd)
	caminhoLog := filepath.Join(g.pasta, "llama-server.log")
	arquivoLog, _ := os.OpenFile(caminhoLog, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if arquivoLog != nil {
		cmd.Stdout = arquivoLog
		cmd.Stderr = arquivoLog
	}

	g.mu.Lock()
	if g.parado {
		g.mu.Unlock()
		if arquivoLog != nil {
			arquivoLog.Close()
		}
		return errors.New("o agente está encerrando")
	}
	g.status.Pronto = false
	g.status.Estado = "carregando"
	g.status.Mensagem = fmt.Sprintf("carregando o DeepHat-V1-7B no PC (contexto de %d tokens, %d threads)...", g.ctxTamanho, g.threads)
	g.mu.Unlock()
	g.avisarMudanca()

	g.logger.Printf("DeepHat-V1-7B: iniciando llama.cpp na porta local %d (contexto=%d, threads=%d)", porta, g.ctxTamanho, g.threads)
	if err := cmd.Start(); err != nil {
		if arquivoLog != nil {
			arquivoLog.Close()
		}
		g.definirErro(fmt.Sprintf("não consegui iniciar o llama.cpp: %v", err))
		return fmt.Errorf("não consegui iniciar o llama.cpp: %w", err)
	}
	base := fmt.Sprintf("http://127.0.0.1:%d", porta)
	g.mu.Lock()
	g.cmd = cmd
	g.serverURL = base
	g.porta = porta
	g.status.Porta = porta
	g.modelID = ""
	g.mu.Unlock()
	go g.observarProcesso(cmd, arquivoLog)

	prazo := time.Now().Add(g.timeoutInicio)
	for {
		if err := g.verificarSaude(ctx, base+"/health"); err == nil {
			g.mu.Lock()
			if g.cmd == cmd {
				g.status.Pronto = true
				g.status.Estado = "pronto"
				g.status.Mensagem = "modelo carregado no PC"
				g.status.Progresso = 100
				g.agendarOciosidadeLocked()
				g.mu.Unlock()
				g.avisarMudanca()
				g.logger.Printf("DeepHat-V1-7B: carregado e pronto no PC (porta %d).", porta)
				return nil
			}
			g.mu.Unlock()
		}
		if ctx.Err() != nil {
			g.pararServidor("ocioso", "carregamento cancelado; carrega no próximo pedido")
			return ctx.Err()
		}
		if time.Now().After(prazo) {
			g.pararServidor("erro", "tempo esgotado ao carregar o DeepHat-V1-7B no PC")
			return fmt.Errorf("tempo esgotado (%s) ao carregar o DeepHat-V1-7B no PC; veja %s", g.timeoutInicio, caminhoLog)
		}
		if !g.processoAtual(cmd) {
			detalhe := ultimaLinhaLog(caminhoLog)
			if detalhe == "" {
				detalhe = "sem detalhe no log"
			}
			msg := fmt.Sprintf("o llama.cpp encerrou ao carregar o modelo: %s", detalhe)
			g.definirErro(msg)
			return errors.New(msg)
		}
		select {
		case <-ctx.Done():
			g.pararServidor("ocioso", "carregamento cancelado; carrega no próximo pedido")
			return ctx.Err()
		case <-time.After(400 * time.Millisecond):
		}
	}
}

func (g *GerenciadorLocal) descobrirModelID(ctx context.Context, base string) string {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/v1/models", nil)
	if err != nil {
		return ""
	}
	resp, err := (&http.Client{Timeout: 5 * time.Second}).Do(req)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return ""
	}
	var dados struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&dados) != nil {
		return ""
	}
	for _, m := range dados.Data {
		if strings.TrimSpace(m.ID) != "" {
			return m.ID
		}
	}
	return ""
}

type toolCallLocal struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Arguments any    `json:"arguments"`
}

type respostaLocal struct {
	Content      string          `json:"content"`
	ToolCalls    []toolCallLocal `json:"toolCalls"`
	FinishReason string          `json:"finishReason"`
	ModeloUsado  string          `json:"modeloUsado"`
}

func textoDoConteudoLocal(v any) string {
	switch c := v.(type) {
	case nil:
		return ""
	case string:
		return c
	case []any:
		var b strings.Builder
		for _, parte := range c {
			if m, ok := parte.(map[string]any); ok {
				if t, ok := m["text"].(string); ok {
					b.WriteString(t)
				}
			}
		}
		return b.String()
	default:
		return fmt.Sprint(c)
	}
}

func (g *GerenciadorLocal) chat(ctx context.Context, corpo map[string]any) (string, error) {
	if corpo == nil {
		return "", errors.New("pedido de chat local vazio")
	}
	if err := g.garantirServidor(ctx); err != nil {
		return "", err
	}
	defer g.resetarOciosidade()

	g.mu.Lock()
	base := g.serverURL
	modelID := g.modelID
	g.mu.Unlock()
	if base == "" {
		return "", errors.New("o servidor local do modelo não está pronto")
	}
	if modelID == "" {
		modelID = g.descobrirModelID(ctx, base)
		if modelID == "" {
			modelID = "deephat-v1-7b"
		}
		g.mu.Lock()
		if g.serverURL == base {
			g.modelID = modelID
		}
		g.mu.Unlock()
	}

	payload := map[string]any{
		"model":    modelID,
		"messages": corpo["messages"],
		"stream":   false,
	}
	if tools, ok := corpo["tools"].([]any); ok {
		permitidas := ferramentasPermitidasLocal(tools)
		if len(permitidas) > 0 {
			payload["tools"] = permitidas
			payload["tool_choice"] = "auto"
		}
	}
	if temp, ok := corpo["temperature"]; ok {
		payload["temperature"] = temp
	}
	if mt, ok := corpo["max_tokens"].(float64); ok && mt > 0 {
		if mt > 4096 {
			mt = 4096
		}
		payload["max_tokens"] = int(mt)
	}
	dados, err := json.Marshal(payload)
	if err != nil {
		return "", fmt.Errorf("não consegui montar o pedido do modelo local: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/v1/chat/completions", bytes.NewReader(dados))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	cliente := &http.Client{}
	resp, err := cliente.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "", fmt.Errorf("não consegui falar com o servidor local do modelo: %w", err)
	}
	defer resp.Body.Close()
	bruto, _ := io.ReadAll(io.LimitReader(resp.Body, limiteRespostaLocal))
	if resp.StatusCode != http.StatusOK {
		detalhe := resumir(string(bruto), 500)
		var e struct {
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(bruto, &e) == nil && strings.TrimSpace(e.Error.Message) != "" {
			detalhe = resumir(e.Error.Message, 500)
		}
		return "", fmt.Errorf("o servidor local do modelo respondeu HTTP %d: %s", resp.StatusCode, detalhe)
	}
	var dadosResp struct {
		Model   string `json:"model"`
		Choices []struct {
			FinishReason string `json:"finish_reason"`
			Message      struct {
				Content   any `json:"content"`
				ToolCalls []struct {
					ID       string `json:"id"`
					Function struct {
						Name      string `json:"name"`
						Arguments any    `json:"arguments"`
					} `json:"function"`
				} `json:"tool_calls"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(bruto, &dadosResp); err != nil {
		return "", fmt.Errorf("resposta inválida do servidor local: %w", err)
	}
	if len(dadosResp.Choices) == 0 {
		return "", errors.New("o servidor local do modelo não devolveu resposta")
	}
	escolha := dadosResp.Choices[0]
	saida := respostaLocal{
		Content:      textoDoConteudoLocal(escolha.Message.Content),
		FinishReason: escolha.FinishReason,
		ModeloUsado:  nomeModeloLocal,
	}
	for _, tc := range escolha.Message.ToolCalls {
		if strings.TrimSpace(tc.Function.Name) == "" {
			continue
		}
		id := strings.TrimSpace(tc.ID)
		if id == "" {
			id = fmt.Sprintf("local_%d", time.Now().UnixNano())
		}
		args := tc.Function.Arguments
		if _, ok := args.(string); !ok && args != nil {
			if b, err := json.Marshal(args); err == nil {
				args = string(b)
			} else {
				args = "{}"
			}
		}
		saida.ToolCalls = append(saida.ToolCalls, toolCallLocal{ID: id, Name: tc.Function.Name, Arguments: args})
	}
	if strings.TrimSpace(saida.Content) == "" && len(saida.ToolCalls) == 0 {
		return "", errors.New("o servidor local devolveu uma resposta vazia")
	}
	resultado, err := json.Marshal(saida)
	if err != nil {
		return "", err
	}
	return string(resultado), nil
}

func (g *GerenciadorLocal) parar() {
	g.mu.Lock()
	g.parado = true
	if g.cancelarPrep != nil {
		g.cancelarPrep()
		g.cancelarPrep = nil
	}
	if g.idleTimer != nil {
		g.idleTimer.Stop()
		g.idleTimer = nil
	}
	g.mu.Unlock()
	g.pararServidor("", "")
}

// ferramentasPermitidasLocal mantém, por segurança, só a pesquisa na web no
// DeepHat-V1-7B (modo normal).
func ferramentasPermitidasLocal(tools []any) []any {
	filtradas := make([]any, 0, 1)
	for _, t := range tools {
		m, ok := t.(map[string]any)
		if !ok {
			continue
		}
		fn, ok := m["function"].(map[string]any)
		if !ok {
			continue
		}
		if nome, _ := fn["name"].(string); nome == "pesquisar_web" {
			filtradas = append(filtradas, t)
		}
	}
	return filtradas
}

func (e *Executor) prepararModeloLocal() (string, error) {
	if e.local == nil {
		return "", errors.New("modelo local não configurado no agente")
	}
	status := e.local.preparar()
	dados, _ := json.Marshal(status)
	return string(dados), nil
}

func (e *Executor) chatLocal(ctx context.Context, args map[string]json.RawMessage) (string, error) {
	if e.local == nil {
		return "", errors.New("modelo local não configurado no agente")
	}
	bruto, ok := args["messages"]
	if !ok || len(bruto) == 0 {
		return "", errors.New("o campo \"messages\" é obrigatório")
	}
	var mensagens []any
	if err := json.Unmarshal(bruto, &mensagens); err != nil || len(mensagens) == 0 {
		return "", errors.New("o campo \"messages\" precisa ser uma lista não vazia")
	}
	if len(mensagens) > 100 {
		mensagens = mensagens[len(mensagens)-100:]
	}
	corpo := map[string]any{"messages": mensagens}
	if tb, ok := args["tools"]; ok && len(tb) > 0 && string(tb) != "null" {
		var tools []any
		if json.Unmarshal(tb, &tools) == nil {
			corpo["tools"] = ferramentasPermitidasLocal(tools)
		}
	}
	if tb, ok := args["temperature"]; ok {
		var temp float64
		if json.Unmarshal(tb, &temp) == nil && temp >= 0 && temp <= 2 {
			corpo["temperature"] = temp
		}
	}
	if tb, ok := args["max_tokens"]; ok {
		var maxTokens float64
		if json.Unmarshal(tb, &maxTokens) == nil && maxTokens > 0 {
			corpo["max_tokens"] = maxTokens
		}
	}
	return e.local.chat(ctx, corpo)
}
