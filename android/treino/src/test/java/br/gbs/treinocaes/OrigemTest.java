package br.gbs.treinocaes;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class OrigemTest {
  @Test public void enderecoSoHttps() {
    assertEquals("https://busca.exemplo.com", Origem.normalizar(" https://Busca.Exemplo.com/painel?x=1 "));
    assertEquals("https://busca.exemplo.com", Origem.normalizar("busca.exemplo.com"));
    assertEquals("https://busca.exemplo.com:8443", Origem.normalizar("https://busca.exemplo.com:8443/"));
    assertEquals("https://busca.exemplo.com", Origem.normalizar("https://busca.exemplo.com:443"));
    assertNull(Origem.normalizar("http://busca.exemplo.com"));
    assertNull(Origem.normalizar("javascript:alert(1)"));
    assertNull(Origem.normalizar("https://user:senha@busca.exemplo.com"));
    assertNull(Origem.normalizar("https://localhost"));
    assertNull(Origem.normalizar(""));
    assertNull(Origem.normalizar(null));
  }

  @Test public void mesmaOrigem() {
    String o = "https://busca.exemplo.com";
    assertTrue(Origem.mesma(o, "https://busca.exemplo.com/treino-caes.html#app=1"));
    assertFalse(Origem.mesma(o, "https://busca.exemplo.com.outro.com/"));
    assertFalse(Origem.mesma(o, "http://busca.exemplo.com/"));
    assertFalse(Origem.mesma(o, "https://outro.com/"));
    assertFalse(Origem.mesma(null, "https://busca.exemplo.com/"));
  }

  @Test public void nomeDeArquivo() {
    assertEquals("treino-rex.csv", Origem.nomeSeguro("treino-rex.csv", "text/csv"));
    assertEquals("passwd.csv", Origem.nomeSeguro("../../etc/passwd", "text/csv; charset=utf-8"));
    assertEquals("a_b.txt", Origem.nomeSeguro("a*b", "text/plain"));
    assertEquals("treino.json", Origem.nomeSeguro("...", "application/json"));
    assertNull(Origem.nomeSeguro("x.apk", "application/vnd.android.package-archive"));
    assertNull(Origem.nomeSeguro("x.html", "text/html"));
  }
}
