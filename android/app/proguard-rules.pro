# Regras ProGuard / R8 — What' Money (Release Google Play)

# Preserva Capacitor Bridge e anotações de plugins nativos
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @android.webkit.JavascriptInterface <methods>;
}

# Preserva plugin nativo PrivacyScreen e MainActivity
-keep class com.whatmoney.app.** { *; }

# Preserva SQLCipher (AES-256) e @capacitor-community/sqlite
-keep class net.sqlcipher.** { *; }
-keep class net.sqlcipher.database.** { *; }
-keep class com.getcapacitor.community.database.sqlite.** { *; }

# Preserva plugins de Biometria Nativa e Android Keystore
-keep class ee.forgr.biometric.** { *; }
-keep class com.whitestein.securestorage.** { *; }
-keep class androidx.biometric.** { *; }

# Evita warnings de bibliotecas nativas
-dontwarn net.sqlcipher.**
-dontwarn org.apache.cordova.**
