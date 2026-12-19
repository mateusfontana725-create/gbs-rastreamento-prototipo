package br.gbs.treinocaes;

import java.net.URI;
import java.util.Locale;

/**
 * Regras sem Android (testadas em OrigemTest): endereço do servidor (sempre https, só esquema + host [+ porta])
 * e nome de arquivo seguro para salvar em Downloads.
 */
final class Origem {
  private Origem() {}

  /** "https://host[:porta]" a partir do que foi digitado ou fixado no build; null se não for https válido. */
  static String normalizar(String texto) {
    if (texto == null) return null;
    String t = texto.trim();
    if (t.isEmpty()) return null;
    if (!t.contains("://")) t = "https://" + t;
    try {
      URI u = new URI(t);
      if (!"https".equalsIgnoreCase(u.getScheme())) return null;
      String host = u.getHost();
      if (host == null || host.isEmpty() || u.getUserInfo() != null) return null;
      if (!host.matches("[A-Za-z0-9.-]+") || host.startsWith(".") || host.endsWith(".") || !host.contains(".")) return null;
      int porta = u.getPort();
      return "https://" + host.toLowerCase(Locale.ROOT) + (porta > 0 && porta != 443 ? ":" + porta : "");
    } catch (Exception e) {
      return null;
    }
  }

  /** O endereço é do mesmo servidor (navega dentro do aplicativo)? */
  static boolean mesma(String origem, String url) {
    if (origem == null || url == null) return false;
    try {
      URI u = new URI(url);
      if (!"https".equalsIgnoreCase(u.getScheme()) || u.getHost() == null) return false;
      int porta = u.getPort();
      String o = "https://" + u.getHost().toLowerCase(Locale.ROOT) + (porta > 0 && porta != 443 ? ":" + porta : "");
      return o.equals(origem);
    } catch (Exception e) {
      return false;
    }
  }

  /** Nome de arquivo sem pastas nem caracteres estranhos; sempre com uma extensão permitida. */
  static String nomeSeguro(String nome, String tipo) {
    String n = nome == null ? "" : nome;
    int barra = Math.max(n.lastIndexOf('/'), n.lastIndexOf('\\'));
    if (barra >= 0) n = n.substring(barra + 1);
    n = n.replaceAll("[^A-Za-z0-9 ._()-]", "_").replaceAll("^[ .]+", "").trim();
    if (n.length() > 80) n = n.substring(n.length() - 80);
    String ext = extensao(tipo);
    if (ext == null) return null;
    if (n.isEmpty()) n = "treino";
    if (!n.toLowerCase(Locale.ROOT).endsWith("." + ext)) n = n + "." + ext;
    return n;
  }

  /** Tipos que a página pode salvar (planilha e textos). Outro tipo: null (recusado). */
  static String extensao(String tipo) {
    String t = tipo == null ? "" : tipo.toLowerCase(Locale.ROOT).split(";")[0].trim();
    switch (t) {
      case "text/csv": return "csv";
      case "text/plain": return "txt";
      case "application/json": return "json";
      default: return null;
    }
  }
}
