# A página chama os métodos da ponte (@JavascriptInterface) por nome: não podem ser renomeados.
-keepattributes SourceFile,LineNumberTable,JavascriptInterface
-keepclassmembers class br.gbs.treinocaes.MainActivity$Ponte {
  @android.webkit.JavascriptInterface <methods>;
}
