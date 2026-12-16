package com.whatmoney.app;

import android.app.Notification;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Serviço nativo Android que escuta EXCLUSIVAMENTE notificações de aplicativos bancários
 * brasileiros autorizados (Sicoob, Nubank, Banco do Brasil, BRB, Itaú, Inter, Bradesco,
 * Santander, Caixa, C6, Mercado Pago, PicPay, BTG, XP, Sicredi, PagBank, Neon, etc.)
 * para lançar compras no cartão e Pix em poucos segundos, mesmo com o app fechado.
 */
public class BankNotificationListenerService extends NotificationListenerService {

    public static final String PREFS_NAME = "my_money_bank_notif_prefs";
    public static final String KEY_QUEUE = "pending_notifications_v1";
    private static final int MAX_QUEUE_SIZE = 100;

    private static final Set<String> BANK_PACKAGES = new HashSet<>(Arrays.asList(
        // Sicoob
        "br.com.sicoobnet",
        "br.com.sicoob.sisbr.app",
        "br.com.sicoob.sicoobcard",
        // Nubank
        "com.nu.production",
        // Banco do Brasil
        "br.com.bb.android",
        "br.com.bb.ourocard",
        // BRB
        "br.com.brb.bank",
        "br.com.brb.brbcard",
        "br.com.brb.fla",
        "br.com.brb.mobile",
        // Itaú
        "com.itau",
        "com.itau.pers",
        "com.itaucard.activity",
        "com.itau.iti",
        // Inter
        "br.com.intermedium",
        // Bradesco
        "com.bradesco",
        "com.bradesco.cartoes",
        "br.com.bradesco.next",
        // Santander
        "com.santander.app",
        "br.com.santander.way",
        // Caixa
        "br.com.gabba.Caixa",
        "br.gov.caixa.tem",
        "br.com.caixa.cartoes",
        // C6 Bank
        "com.c6bank.app",
        // Mercado Pago / PicPay / PagBank / Neon / BTG / XP / Sicredi / Outros
        "com.mercadopago.wallet",
        "com.picpay",
        "br.com.uol.ps.myaccount",
        "br.com.neon",
        "com.btg.pactual.banking",
        "br.com.xp.carteira",
        "br.com.sicredi.app.home",
        "br.com.sicredi.woop",
        "br.com.banrisul",
        "br.com.original.bank",
        "br.com.safra.wallet",
        "br.com.bancobv.app",
        "br.com.bancopan.cartoes",
        "com.cora.app",
        "com.stone.ton",
        "br.com.stone.conta"
    ));

    public static synchronized JSONArray drainQueue(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_QUEUE, "[]");
        JSONArray arr;
        try {
            arr = new JSONArray(raw);
        } catch (Exception e) {
            arr = new JSONArray();
        }
        prefs.edit().putString(KEY_QUEUE, "[]").apply();
        return arr;
    }

    private static synchronized void enqueue(Context context, JSONObject item) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_QUEUE, "[]");
        JSONArray arr;
        try {
            arr = new JSONArray(raw);
        } catch (Exception e) {
            arr = new JSONArray();
        }

        String dedupKey = item.optString("dedupKey", "");
        for (int i = 0; i < arr.length(); i++) {
            JSONObject existing = arr.optJSONObject(i);
            if (existing != null && dedupKey.equals(existing.optString("dedupKey", ""))) {
                return;
            }
        }

        arr.put(item);
        if (arr.length() > MAX_QUEUE_SIZE) {
            JSONArray trimmed = new JSONArray();
            int start = arr.length() - MAX_QUEUE_SIZE;
            for (int i = start; i < arr.length(); i++) {
                trimmed.put(arr.opt(i));
            }
            arr = trimmed;
        }

        prefs.edit().putString(KEY_QUEUE, arr.toString()).apply();
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();
        if (pkg == null || !BANK_PACKAGES.contains(pkg)) return;

        Notification notification = sbn.getNotification();
        if (notification == null || notification.extras == null) return;
        Bundle extras = notification.extras;

        CharSequence titleCs = extras.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence bigTextCs = extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
        CharSequence textCs = extras.getCharSequence(Notification.EXTRA_TEXT);

        String title = titleCs != null ? titleCs.toString().trim() : "";
        String body = bigTextCs != null && bigTextCs.length() > 0
            ? bigTextCs.toString().trim()
            : (textCs != null ? textCs.toString().trim() : "");

        if (title.isEmpty() && body.isEmpty()) return;

        long postTime = sbn.getPostTime();
        long minuteBucket = postTime / 60000L;
        String dedupKey = pkg + "|" + minuteBucket + "|" + title + "|" + body;

        try {
            JSONObject item = new JSONObject();
            item.put("packageName", pkg);
            item.put("title", title);
            item.put("text", body);
            item.put("postTime", postTime);
            item.put("dedupKey", dedupKey);

            // Se o plugin está ativo com o app aberto, entrega ao vivo; senão guarda na fila
            boolean deliveredLive = BankNotificationPlugin.emitLiveNotification(item);
            if (!deliveredLive) {
                enqueue(getApplicationContext(), item);
            }
        } catch (Exception ignored) {
            // Nunca derruba o serviço de sistema
        }
    }
}
