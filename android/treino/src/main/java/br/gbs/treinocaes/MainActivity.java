package br.gbs.treinocaes;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * Aplicativo do Treinamento de cães: a página treino-caes.html do servidor GBS numa WebView presa a esse servidor.
 * Login, registros e regras são os da página (k9-treino.js / k9-treino-tela.js); aqui só ficam a tela, o endereço do
 * servidor (fixado no build por GBS_ORIGEM ou digitado na primeira vez) e salvar a planilha em Downloads.
 */
public class MainActivity extends Activity {
  private static final String PREFS = "treino";
  private static final String CHAVE_ORIGEM = "origem";
  private static final int LIMITE_ARQUIVO = 5 * 1024 * 1024;

  private FrameLayout raiz;
  private WebView web;
  private String origem;

  @Override protected void onCreate(Bundle salvo) {
    super.onCreate(salvo);
    raiz = new FrameLayout(this);
    raiz.setBackgroundColor(getColor(R.color.fundo));
    raiz.setOnApplyWindowInsetsListener((v, ins) -> {
      if (Build.VERSION.SDK_INT >= 30) {
        android.graphics.Insets b = ins.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
        v.setPadding(b.left, b.top, b.right, b.bottom);
      } else {
        @SuppressWarnings("deprecation") int t = ins.getSystemWindowInsetTop(), e = ins.getSystemWindowInsetLeft(),
            d = ins.getSystemWindowInsetRight(), f = ins.getSystemWindowInsetBottom();
        v.setPadding(e, t, d, f);
      }
      return ins;
    });
    setContentView(raiz);
    origem = Origem.normalizar(BuildConfig.ORIGEM);
    if (origem == null) origem = Origem.normalizar(prefs().getString(CHAVE_ORIGEM, null));
    if (origem == null) mostrarServidor(); else abrirPagina();
  }

  private SharedPreferences prefs() { return getSharedPreferences(PREFS, MODE_PRIVATE); }
  private boolean origemFixa() { return Origem.normalizar(BuildConfig.ORIGEM) != null; }

  /* ------------------------------------------------------------------ */
  /* Página                                                              */
  /* ------------------------------------------------------------------ */
  @android.annotation.SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
  private void abrirPagina() {
    raiz.removeAllViews();
    if (web == null) {
      web = new WebView(this);
      WebSettings s = web.getSettings();
      s.setJavaScriptEnabled(true);
      s.setDomStorageEnabled(true);
      s.setAllowFileAccess(false);
      s.setAllowContentAccess(false);
      s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
      s.setUserAgentString(s.getUserAgentString() + " GBSTreino/" + BuildConfig.VERSION_NAME);
      web.setWebViewClient(new WebViewClient() {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
          if (Origem.mesma(origem, r.getUrl().toString())) return false;
          abrirExterno(r.getUrl());   // outros sites, e-mail, telefone: fora do aplicativo
          return true;
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
          if (r.isForMainFrame()) mostrarErro();
        }
      });
      // links de download do servidor (ex.: o próprio APK): o navegador do celular baixa
      web.setDownloadListener((url, ua, disp, tipo, tam) -> { if (url != null && url.startsWith("https://")) abrirExterno(Uri.parse(url)); });
      web.addJavascriptInterface(new Ponte(), "GBSTreinoNativo");
    }
    raiz.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    web.loadUrl(origem + "/treino-caes.html#app=1");
  }

  private void abrirExterno(Uri u) {
    String esq = u.getScheme();
    if (!"https".equals(esq) && !"mailto".equals(esq) && !"tel".equals(esq)) return;
    try {
      startActivity(new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    } catch (ActivityNotFoundException e) {
      Toast.makeText(this, R.string.sem_app_para_abrir, Toast.LENGTH_LONG).show();
    }
  }

  @SuppressWarnings("deprecation")
  @Override public void onBackPressed() {
    if (web != null && web.getParent() != null && web.canGoBack()) web.goBack();
    else super.onBackPressed();
  }

  @Override protected void onDestroy() {
    if (web != null) { web.destroy(); web = null; }
    super.onDestroy();
  }

  /* ------------------------------------------------------------------ */
  /* Telas nativas: endereço do servidor e sem internet                  */
  /* ------------------------------------------------------------------ */
  private LinearLayout coluna() {
    LinearLayout c = new LinearLayout(this);
    c.setOrientation(LinearLayout.VERTICAL);
    c.setGravity(Gravity.CENTER);
    int p = (int) (24 * getResources().getDisplayMetrics().density);
    c.setPadding(p, p, p, p);
    return c;
  }

  private TextView texto(int id, float tam) {
    TextView t = new TextView(this);
    t.setText(id);
    t.setTextColor(Color.WHITE);
    t.setTextSize(tam);
    t.setGravity(Gravity.CENTER);
    t.setPadding(0, 0, 0, (int) (14 * getResources().getDisplayMetrics().density));
    return t;
  }

  private Button botao(int id, View.OnClickListener acao) {
    Button b = new Button(this);
    b.setText(id);
    b.setOnClickListener(acao);
    return b;
  }

  private void mostrarServidor() {
    raiz.removeAllViews();
    LinearLayout c = coluna();
    c.addView(texto(R.string.servidor_titulo, 22));
    c.addView(texto(R.string.servidor_texto, 15));
    EditText campo = new EditText(this);
    campo.setHint(R.string.servidor_dica);
    campo.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
    campo.setTextColor(Color.WHITE);
    campo.setHintTextColor(Color.GRAY);
    campo.setSingleLine(true);
    if (origem != null) campo.setText(origem);
    c.addView(campo, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
    c.addView(botao(R.string.servidor_ok, v -> {
      String o = Origem.normalizar(campo.getText().toString());
      if (o == null) { Toast.makeText(this, R.string.servidor_invalido, Toast.LENGTH_LONG).show(); return; }
      origem = o;
      prefs().edit().putString(CHAVE_ORIGEM, o).apply();
      abrirPagina();
    }));
    raiz.addView(c, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
  }

  private void mostrarErro() {
    raiz.removeAllViews();
    LinearLayout c = coluna();
    c.addView(texto(R.string.sem_pagina_titulo, 22));
    c.addView(texto(R.string.sem_pagina_texto, 15));
    c.addView(botao(R.string.tentar_de_novo, v -> abrirPagina()));
    if (!origemFixa()) c.addView(botao(R.string.trocar_servidor, v -> mostrarServidor()));
    raiz.addView(c, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
  }

  /* ------------------------------------------------------------------ */
  /* Ponte com a página: salvar a planilha/texto em Downloads             */
  /* ------------------------------------------------------------------ */
  final class Ponte {
    /** Devolve "ok:<nome>" ou "erro:<motivo>". Só planilha (csv), texto e json; até 5 MB. */
    @JavascriptInterface public String salvarArquivo(String nome, String base64, String tipo) {
      String n = Origem.nomeSeguro(nome, tipo);
      if (n == null) return "erro:tipo";
      byte[] dados;
      try { dados = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT); } catch (IllegalArgumentException e) { return "erro:conteudo"; }
      if (dados.length == 0 || dados.length > LIMITE_ARQUIVO) return "erro:tamanho";
      String mime = tipo.split(";")[0].trim();
      try {
        if (Build.VERSION.SDK_INT >= 29) {
          ContentValues v = new ContentValues();
          v.put(MediaStore.MediaColumns.DISPLAY_NAME, n);
          v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
          v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/GBS Treino");
          ContentResolver cr = getContentResolver();
          Uri u = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
          if (u == null) return "erro:salvar";
          try (OutputStream o = cr.openOutputStream(u)) {
            if (o == null) return "erro:salvar";
            o.write(dados);
          }
        } else {
          // Android 9 ou anterior: pasta Downloads do próprio aplicativo (sem pedir permissão)
          File pasta = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
          if (pasta == null || (!pasta.exists() && !pasta.mkdirs())) return "erro:salvar";
          try (FileOutputStream o = new FileOutputStream(new File(pasta, n))) { o.write(dados); }
        }
      } catch (Exception e) {
        return "erro:salvar";
      }
      final String feito = n;
      runOnUiThread(() -> Toast.makeText(MainActivity.this, getString(R.string.arquivo_salvo, feito), Toast.LENGTH_LONG).show());
      return "ok:" + n;
    }
  }
}
