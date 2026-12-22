package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func argsDeTeste(t *testing.T, valor any) map[string]json.RawMessage {
	t.Helper()
	bruto, err := json.Marshal(valor)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	var args map[string]json.RawMessage
	if err := json.Unmarshal(bruto, &args); err != nil {
		t.Fatalf("json.Unmarshal: %v", err)
	}
	return args
}

func TestOperacaoEscopoNoAgente(t *testing.T) {
	dir := t.TempDir()
	executor, err := novoExecutor(&Config{
		PastaTrabalho:              dir,
		TempoLimiteComandoSegundos: 10,
		LimiteSaidaBytes:           4096,
	})
	if err != nil {
		t.Fatalf("novoExecutor: %v", err)
	}
	for _, nome := range []string{"permitido.txt", "fora.txt"} {
		if err := os.WriteFile(filepath.Join(dir, nome), []byte("conteudo"), 0o644); err != nil {
			t.Fatalf("criar %s: %v", nome, err)
		}
	}
	ctx := context.Background()
	const operacao = "op-teste-123"

	// Autoriza só apagar permitido.txt.
	saida, err := executor.executarFerramenta(ctx, "autorizar_operacao", argsDeTeste(t, map[string]any{
		"operacaoId": operacao,
		"passos":     []map[string]string{{"ferramenta": "apagar_arquivo", "alvo": "permitido.txt"}},
	}), "")
	if err != nil {
		t.Fatalf("autorizar_operacao: %v", err)
	}
	if !strings.Contains(saida, "1 passo") {
		t.Fatalf("saída inesperada ao autorizar: %q", saida)
	}

	// Passo dentro do escopo executa.
	if _, err := executor.executarFerramenta(ctx, "apagar_arquivo", argsDeTeste(t, map[string]any{
		"caminho": "permitido.txt",
	}), operacao); err != nil {
		t.Fatalf("passo dentro do escopo deveria executar: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "permitido.txt")); !os.IsNotExist(err) {
		t.Fatalf("permitido.txt deveria ter sido apagado")
	}

	// Outro alvo (fora.txt) recusa e não apaga nada.
	_, err = executor.executarFerramenta(ctx, "apagar_arquivo", argsDeTeste(t, map[string]any{
		"caminho": "fora.txt",
	}), operacao)
	if err == nil || !strings.Contains(err.Error(), "fora do escopo autorizado") {
		t.Fatalf("outro alvo deveria ser recusado, veio: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "fora.txt")); err != nil {
		t.Fatalf("fora.txt não deveria ser apagado: %v", err)
	}

	// Outra pasta também é recusada.
	os.MkdirAll(filepath.Join(dir, "outra"), 0o755)
	os.WriteFile(filepath.Join(dir, "outra", "permitido.txt"), []byte("x"), 0o644)
	_, err = executor.executarFerramenta(ctx, "apagar_arquivo", argsDeTeste(t, map[string]any{
		"caminho": "outra/permitido.txt",
	}), operacao)
	if err == nil || !strings.Contains(err.Error(), "fora do escopo autorizado") {
		t.Fatalf("outra pasta deveria ser recusada, veio: %v", err)
	}

	// Operação desconhecida é recusada.
	_, err = executor.executarFerramenta(ctx, "ler_arquivo", argsDeTeste(t, map[string]any{
		"caminho": "fora.txt",
	}), "op-desconhecida")
	if err == nil || !strings.Contains(err.Error(), "não foi autorizada neste PC") {
		t.Fatalf("operação desconhecida deveria ser recusada, veio: %v", err)
	}

	// Encerrar a operação faz os passos seguintes serem recusados.
	if _, err := executor.executarFerramenta(ctx, "encerrar_operacao", argsDeTeste(t, map[string]any{
		"operacaoId": operacao,
	}), ""); err != nil {
		t.Fatalf("encerrar_operacao: %v", err)
	}
	_, err = executor.executarFerramenta(ctx, "ler_arquivo", argsDeTeste(t, map[string]any{
		"caminho": "fora.txt",
	}), operacao)
	if err == nil {
		t.Fatalf("escopo encerrado deveria recusar")
	}

	// Ferramenta fora da lista de operação não pode entrar no escopo.
	_, err = executor.executarFerramenta(ctx, "autorizar_operacao", argsDeTeste(t, map[string]any{
		"operacaoId": "op-invalida-1",
		"passos":     []map[string]string{{"ferramenta": "melhorar_codigo", "alvo": "x"}},
	}), "")
	if err == nil {
		t.Fatalf("ferramenta fora da operação deveria falhar")
	}

	// Comando autorizado com espaços normalizados executa; comando diferente recusa.
	_, err = executor.executarFerramenta(ctx, "autorizar_operacao", argsDeTeste(t, map[string]any{
		"operacaoId": "op-cmd-123",
		"passos":     []map[string]string{{"ferramenta": "executar_comando", "alvo": "echo  ola"}},
	}), "")
	if err != nil {
		t.Fatalf("autorizar comando: %v", err)
	}
	if _, err := executor.executarFerramenta(ctx, "executar_comando", argsDeTeste(t, map[string]any{
		"comando": "echo ola",
	}), "op-cmd-123"); err != nil {
		t.Fatalf("comando normalizado deveria executar: %v", err)
	}
	_, err = executor.executarFerramenta(ctx, "executar_comando", argsDeTeste(t, map[string]any{
		"comando": "echo outro",
	}), "op-cmd-123")
	if err == nil || !strings.Contains(err.Error(), "fora do escopo autorizado") {
		t.Fatalf("comando diferente deveria ser recusado, veio: %v", err)
	}

	// Sem id de operação (modo normal), nada muda: o comando executa como antes.
	if _, err := executor.executarFerramenta(ctx, "ler_arquivo", argsDeTeste(t, map[string]any{
		"caminho": "fora.txt",
	}), ""); err != nil {
		t.Fatalf("modo normal deveria continuar funcionando: %v", err)
	}
}
