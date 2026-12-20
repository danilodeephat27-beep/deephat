package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"
)

// TestLlamaHelper é um llama-server falso usado pelos testes de processo:
// o teste cria um script que executa este binário de teste com
// DEEPHAT_FAKE_LLAMA=1 e os mesmos argumentos que o agente passaria.
func TestLlamaHelper(t *testing.T) {
	if os.Getenv("DEEPHAT_FAKE_LLAMA") != "1" {
		t.Skip("helper do llama-server falso")
	}
	porta := ""
	for i := 0; i+1 < len(os.Args); i++ {
		if os.Args[i] == "--port" {
			porta = os.Args[i+1]
			break
		}
	}
	if porta == "" {
		fmt.Fprintln(os.Stderr, "helper: sem --port")
		os.Exit(2)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	})
	mux.HandleFunc("/v1/models", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"deephat-v1-7b"}]}`))
	})
	mux.HandleFunc("/v1/chat/completions", func(w http.ResponseWriter, r *http.Request) {
		var corpo struct {
			Messages []struct {
				Role    string `json:"role"`
				Content any    `json:"content"`
			} `json:"messages"`
			Tools []struct {
				Function struct {
					Name string `json:"name"`
				} `json:"function"`
			} `json:"tools"`
		}
		if err := json.NewDecoder(r.Body).Decode(&corpo); err != nil {
			http.Error(w, `{"error":{"message":"json inválido"}}`, http.StatusBadRequest)
			return
		}
		ultimo := ""
		if len(corpo.Messages) > 0 {
			ultimo = textoDoConteudoLocal(corpo.Messages[len(corpo.Messages)-1].Content)
		}
		nomes := make([]string, 0, len(corpo.Tools))
		for _, ferramenta := range corpo.Tools {
			nomes = append(nomes, ferramenta.Function.Name)
		}
		conteudo := "eco:" + ultimo + "|tools:" + strings.Join(nomes, ",")
		resposta := map[string]any{
			"id":    "fake-local",
			"model": "deephat-v1-7b",
			"choices": []any{
				map[string]any{
					"index":         0,
					"finish_reason": "stop",
					"message":       map[string]any{"role": "assistant", "content": conteudo},
				},
			},
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resposta)
	})
	if err := http.ListenAndServe("127.0.0.1:"+porta, mux); err != nil {
		fmt.Fprintf(os.Stderr, "helper: %v\n", err)
		os.Exit(1)
	}
}

func criarZipTeste(t *testing.T, caminho string, arquivos map[string]string) {
	t.Helper()
	arquivo, err := os.Create(caminho)
	if err != nil {
		t.Fatal(err)
	}
	escritor := zip.NewWriter(arquivo)
	for nome, conteudo := range arquivos {
		f, err := escritor.Create(nome)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.Write([]byte(conteudo)); err != nil {
			t.Fatal(err)
		}
	}
	if err := escritor.Close(); err != nil {
		t.Fatal(err)
	}
	if err := arquivo.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestEscolherAssetLlamaEExtrairZip(t *testing.T) {
	var releases []releaseLlama
	var r1, r2 releaseLlama
	r1.Assets = []struct {
		Name               string `json:"name"`
		BrowserDownloadURL string `json:"browser_download_url"`
	}{
		{Name: "llama-b1-bin-win-cuda-12.4-x64.zip", BrowserDownloadURL: "https://exemplo/cuda.zip"},
		{Name: "cudart-llama-bin-win-cuda-12.4-x64.zip", BrowserDownloadURL: "https://exemplo/cudart.zip"},
	}
	r2.Assets = []struct {
		Name               string `json:"name"`
		BrowserDownloadURL string `json:"browser_download_url"`
	}{
		{Name: "llama-b2-bin-win-cpu-x64.zip", BrowserDownloadURL: "https://exemplo/cpu.zip"},
		{Name: "llama-b2-bin-win-cpu-arm64.zip", BrowserDownloadURL: "https://exemplo/arm.zip"},
	}
	releases = append(releases, r1, r2)
	nome, url := escolherAssetLlama(releases)
	if nome != "llama-b2-bin-win-cpu-x64.zip" || url != "https://exemplo/cpu.zip" {
		t.Fatalf("asset escolhido errado: %q %q", nome, url)
	}
	if n, u := escolherAssetLlama(nil); n != "" || u != "" {
		t.Fatalf("sem releases deveria devolver vazio, veio %q %q", n, u)
	}

	dir := t.TempDir()
	zipPath := filepath.Join(dir, "llama.zip")
	criarZipTeste(t, zipPath, map[string]string{
		"llama-server.exe":    "binario",
		"ggml.dll":            "dll",
		"build/bin/extra.txt": "extra",
	})
	destino := filepath.Join(dir, "llama")
	encontrado, err := extrairZip(zipPath, destino, "llama-server.exe")
	if err != nil {
		t.Fatal(err)
	}
	if encontrado != filepath.Join(destino, "llama-server.exe") {
		t.Fatalf("executável não encontrado: %q", encontrado)
	}
	for _, rel := range []string{"llama-server.exe", "ggml.dll", filepath.Join("build", "bin", "extra.txt")} {
		if !arquivoRegular(filepath.Join(destino, rel)) {
			t.Fatalf("arquivo extraído faltando: %s", rel)
		}
	}
	zipSemExe := filepath.Join(dir, "sem-exe.zip")
	criarZipTeste(t, zipSemExe, map[string]string{"outro.txt": "x"})
	if _, err := extrairZip(zipSemExe, filepath.Join(dir, "outro"), "llama-server.exe"); err == nil {
		t.Fatal("zip sem llama-server.exe deveria falhar")
	}
}

func TestBaixarArquivoComProgressoERetomada(t *testing.T) {
	conteudo := bytes.Repeat([]byte("DeepHat-V1-7B "), 5000)
	servidor := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		inicio := 0
		if faixa := r.Header.Get("Range"); strings.HasPrefix(faixa, "bytes=") {
			partes := strings.Split(strings.TrimPrefix(faixa, "bytes="), "-")
			if n, err := strconv.Atoi(partes[0]); err == nil {
				inicio = n
			}
		}
		if inicio > 0 {
			if inicio >= len(conteudo) {
				w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
				return
			}
			w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", inicio, len(conteudo)-1, len(conteudo)))
			w.Header().Set("Content-Length", strconv.Itoa(len(conteudo)-inicio))
			w.WriteHeader(http.StatusPartialContent)
			_, _ = w.Write(conteudo[inicio:])
			return
		}
		w.Header().Set("Content-Length", strconv.Itoa(len(conteudo)))
		_, _ = w.Write(conteudo)
	}))
	defer servidor.Close()

	g := &GerenciadorLocal{urlModelo: servidor.URL}
	dir := t.TempDir()
	destino := filepath.Join(dir, "modelo.gguf")
	var ultimoBaixado, ultimoTotal int64
	err := g.baixarArquivo(context.Background(), servidor.URL, destino, func(baixado, total int64) {
		ultimoBaixado, ultimoTotal = baixado, total
	})
	if err != nil {
		t.Fatal(err)
	}
	dados, err := os.ReadFile(destino)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(dados, conteudo) {
		t.Fatalf("arquivo baixado difere do original (%d bytes)", len(dados))
	}
	if ultimoBaixado != int64(len(conteudo)) || ultimoTotal != int64(len(conteudo)) {
		t.Fatalf("progresso final errado: %d de %d", ultimoBaixado, ultimoTotal)
	}
	if _, err := os.Stat(destino + ".part"); !os.IsNotExist(err) {
		t.Fatal("o .part deveria ter sido renomeado")
	}

	// Simula download interrompido: existindo .part, continua com Range.
	destino2 := filepath.Join(dir, "retomado.gguf")
	pedaco := len(conteudo) / 3
	if err := os.WriteFile(destino2+".part", conteudo[:pedaco], 0o644); err != nil {
		t.Fatal(err)
	}
	vistoRange := ""
	servidorRange := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		vistoRange = r.Header.Get("Range")
		inicio := pedaco
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", inicio, len(conteudo)-1, len(conteudo)))
		w.Header().Set("Content-Length", strconv.Itoa(len(conteudo)-inicio))
		w.WriteHeader(http.StatusPartialContent)
		_, _ = w.Write(conteudo[inicio:])
	}))
	defer servidorRange.Close()
	if err := g.baixarArquivo(context.Background(), servidorRange.URL, destino2, nil); err != nil {
		t.Fatal(err)
	}
	if vistoRange != fmt.Sprintf("bytes=%d-", pedaco) {
		t.Fatalf("Range não enviado corretamente: %q", vistoRange)
	}
	dados2, err := os.ReadFile(destino2)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(dados2, conteudo) {
		t.Fatal("arquivo retomado difere do original")
	}
}

func TestFerramentasPermitidasLocal(t *testing.T) {
	entrada := []any{
		map[string]any{"type": "function", "function": map[string]any{"name": "executar_comando"}},
		map[string]any{"type": "function", "function": map[string]any{"name": "pesquisar_web"}},
		map[string]any{"type": "function", "function": map[string]any{"name": "ler_arquivo"}},
	}
	saida := ferramentasPermitidasLocal(entrada)
	if len(saida) != 1 {
		t.Fatalf("deveria sobrar só pesquisar_web, sobrou %d", len(saida))
	}
	fn := saida[0].(map[string]any)["function"].(map[string]any)
	if fn["name"] != "pesquisar_web" {
		t.Fatalf("ferramenta errada: %v", fn["name"])
	}
}

func TestGerenciadorLocalCarregaNoPedidoEDescarregaOcioso(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("o script de teste usa shebang do Linux")
	}
	dir := t.TempDir()
	modelo := filepath.Join(dir, "deephat-v1-7b-Q4_K_M.gguf")
	if err := os.WriteFile(modelo, []byte("modelo-falso-para-teste"), 0o644); err != nil {
		t.Fatal(err)
	}
	binarioTeste, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	script := filepath.Join(dir, "llama-server")
	conteudoScript := fmt.Sprintf("#!/bin/sh\nDEEPHAT_FAKE_LLAMA=1 exec %q -test.run '^TestLlamaHelper$' -- \"$@\"\n", binarioTeste)
	if err := os.WriteFile(script, []byte(conteudoScript), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("DEEPHAT_LOCAL_MODEL_PATH", modelo)
	t.Setenv("DEEPHAT_LOCAL_LLAMA_SERVER", script)
	t.Setenv("DEEPHAT_LOCAL_IDLE_SECONDS", "1")
	t.Setenv("DEEPHAT_LOCAL_START_TIMEOUT_SECONDS", "15")
	t.Setenv("DEEPHAT_LOCAL_CONTEXT", "4096")

	cfg := &Config{ArquivoLog: filepath.Join(dir, "agent.log"), ModeloLocalIdleMinutos: 10}
	logger := log.New(io.Discard, "", 0)
	g := novoGerenciadorLocal(cfg, logger)
	defer g.parar()

	inicial := g.statusAtual()
	if !inicial.Baixado || inicial.Estado != "ocioso" || inicial.Pronto {
		t.Fatalf("status inicial inesperado: %+v", inicial)
	}
	if inicial.Modelo != "DeepHat-V1-7B" {
		t.Fatalf("modelo errado: %q", inicial.Modelo)
	}

	pedido := map[string]any{
		"messages": []any{
			map[string]any{"role": "system", "content": "Você é o DeepHat."},
			map[string]any{"role": "user", "content": "Oi, modelo local"},
		},
		"tools": []any{
			map[string]any{"type": "function", "function": map[string]any{"name": "executar_comando"}},
			map[string]any{"type": "function", "function": map[string]any{"name": "pesquisar_web"}},
		},
		"temperature": float64(0.4),
		"max_tokens":  float64(128),
	}
	saida, err := g.chat(context.Background(), pedido)
	if err != nil {
		t.Fatalf("primeiro chat local falhou: %v", err)
	}
	var resposta respostaLocal
	if err := json.Unmarshal([]byte(saida), &resposta); err != nil {
		t.Fatalf("saída do chat local não é JSON válido: %v (%s)", err, saida)
	}
	esperado := "eco:Oi, modelo local|tools:pesquisar_web"
	if resposta.Content != esperado {
		t.Fatalf("resposta inesperada: %q (esperado %q)", resposta.Content, esperado)
	}
	if resposta.ModeloUsado != "DeepHat-V1-7B" {
		t.Fatalf("modelo usado errado: %q", resposta.ModeloUsado)
	}
	carregado := g.statusAtual()
	if !carregado.Pronto || carregado.Estado != "pronto" || !carregado.Baixado {
		t.Fatalf("depois do pedido o modelo deveria estar carregado: %+v", carregado)
	}
	porta := carregado.Porta
	if porta == 0 {
		t.Fatal("porta local não informada no status")
	}

	// Sem pedidos, o servidor local é encerrado após o tempo ocioso.
	prazo := time.Now().Add(8 * time.Second)
	for {
		if time.Now().After(prazo) {
			t.Fatalf("o modelo local não foi descarregado quando ocioso: %+v", g.statusAtual())
		}
		s := g.statusAtual()
		if !s.Pronto && s.Estado == "ocioso" && s.Porta == 0 {
			if !s.Baixado {
				t.Fatalf("depois de descarregar, baixado deveria continuar true: %+v", s)
			}
			break
		}
		time.Sleep(100 * time.Millisecond)
	}

	// Novo pedido carrega de novo (em outra porta local) e responde.
	saida2, err := g.chat(context.Background(), pedido)
	if err != nil {
		t.Fatalf("segundo chat local falhou: %v", err)
	}
	var resposta2 respostaLocal
	if err := json.Unmarshal([]byte(saida2), &resposta2); err != nil {
		t.Fatal(err)
	}
	if resposta2.Content != esperado {
		t.Fatalf("segunda resposta inesperada: %q", resposta2.Content)
	}
	recarregado := g.statusAtual()
	if !recarregado.Pronto || recarregado.Porta == 0 {
		t.Fatalf("o modelo deveria ter recarregado: %+v", recarregado)
	}
}

func TestChatLocalRejeitaPedidoVazio(t *testing.T) {
	e := &Executor{local: &GerenciadorLocal{logger: log.New(io.Discard, "", 0)}}
	if _, err := e.chatLocal(context.Background(), map[string]json.RawMessage{}); err == nil {
		t.Fatal("pedido sem messages deveria falhar")
	}
	if _, err := e.chatLocal(context.Background(), map[string]json.RawMessage{"messages": json.RawMessage(`[]`)}); err == nil {
		t.Fatal("lista de mensagens vazia deveria falhar")
	}
}
