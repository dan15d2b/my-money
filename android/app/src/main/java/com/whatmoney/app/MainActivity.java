package com.whatmoney.app;

import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PrivacyScreenPlugin.class);
        registerPlugin(BankNotificationPlugin.class);
        super.onCreate(savedInstanceState);
        // Privacy Screen (FLAG_SECURE) ativo por padrão: bloqueia prévia nos apps recentes e capturas
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }
}
