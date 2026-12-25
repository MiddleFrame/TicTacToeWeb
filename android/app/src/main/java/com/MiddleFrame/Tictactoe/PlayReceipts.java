package com.MiddleFrame.Tictactoe;

import android.content.Context;
import com.android.billingclient.api.AccountIdentifiers;
import com.android.billingclient.api.Purchase;
import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class PlayReceipts {
    private static final String API = "https://middleframe.duckdns.org:17443/api/billing/google/";
    private volatile HttpsURLConnection connection;
    private volatile boolean cancelled;

    static boolean product(String id) {
        return id != null && id.matches("tttp_pass_[a-z]{3,10}_v1");
    }

    static JSObject status(String value) {
        JSObject result = new JSObject();
        result.put("status", value);
        return result;
    }

    static final class Batch {
        final JSONArray items = new JSONArray();
        String fallback = "none";

        Batch(List<Purchase> purchases, String binding, String selected) throws JSONException {
            for (Purchase purchase : purchases) {
                if (!BuildConfig.APPLICATION_ID.equals(purchase.getPackageName())) continue;
                List<Purchase.Product> products = purchase.getProductsList();
                if (products.size() != 1 || products.get(0).getQuantity() != 1) continue;
                String productId = products.get(0).getProductId();
                if (!product(productId) || (selected != null && !selected.equals(productId))) continue;
                AccountIdentifiers ids = purchase.getAccountIdentifiers();
                if (ids == null || !binding.equals(ids.getObfuscatedAccountId())) {
                    if ("none".equals(fallback)) fallback = "purchase-account";
                    continue;
                }
                if (purchase.getPurchaseState() == Purchase.PurchaseState.PENDING) {
                    fallback = "pending";
                } else if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) {
                    items.put(new JSONObject().put("product", productId).put("token", purchase.getPurchaseToken()));
                }
            }
        }
    }

    void cancel() {
        cancelled = true;
        HttpsURLConnection current = connection;
        if (current != null) current.disconnect();
    }

    JSObject verify(Context context, String owner, Batch batch, boolean restore) throws Exception {
        if (batch.items.length() == 0) return status(batch.fallback);
        String session = SecureSessionPlugin.readToken(context);
        if (session == null || cancelled) throw new IOException();
        JSONObject body = new JSONObject().put("v", 1).put("owner", owner).put("items", batch.items);
        HttpsURLConnection active = (HttpsURLConnection) new URL(API + (restore ? "restore" : "verify")).openConnection();
        connection = active;
        try {
            if (cancelled) throw new IOException();
            active.setInstanceFollowRedirects(false);
            active.setConnectTimeout(7000);
            active.setReadTimeout(18000);
            active.setRequestMethod("POST");
            active.setUseCaches(false);
            active.setDoOutput(true);
            active.setRequestProperty("Content-Type", "application/json");
            active.setRequestProperty("Authorization", "Bearer " + session);
            active.setRequestProperty("X-TTTP-Client", "android");
            byte[] data = body.toString().getBytes(StandardCharsets.UTF_8);
            active.setFixedLengthStreamingMode(data.length);
            try (OutputStream output = active.getOutputStream()) {
                output.write(data);
            }
            int code = active.getResponseCode();
            if (cancelled || !session.equals(SecureSessionPlugin.readToken(context))) throw new IOException();
            if (code != 200) return retry(code, active.getHeaderField("Retry-After"));
            try (InputStream input = active.getInputStream()) {
                JSObject result = response(owner, batch, read(input));
                if (cancelled || !session.equals(SecureSessionPlugin.readToken(context))) throw new IOException();
                return result;
            }
        } finally {
            active.disconnect();
            connection = null;
        }
    }

    static JSObject retry(int code, String retryAfter) {
        JSObject result = status("retry");
        result.put("httpStatus", code);
        if (retryAfter != null && retryAfter.length() <= 64) result.put("retryAfter", retryAfter);
        return result;
    }

    static JSObject response(String owner, Batch batch, JSONObject body) throws JSONException {
        if (!owner.equals(body.getString("owner"))) throw new JSONException("other-owner");
        JSONArray results = body.getJSONArray("results");
        if (results.length() != batch.items.length()) throw new JSONException("incomplete");
        JSObject statuses = new JSObject();
        for (int i = 0; i < results.length(); i++) {
            JSONObject result = results.getJSONObject(i);
            String id = result.getString("product");
            String state = result.getString("status");
            if (!id.equals(batch.items.getJSONObject(i).getString("product")) ||
                !state.matches("active|revoked|confirming|pending|purchase-account|purchase-invalid")) {
                throw new JSONException("invalid-result");
            }
            statuses.put(id, state);
        }
        JSObject value = status("checked");
        value.put("products", statuses);
        if ("pending".equals(batch.fallback)) value.put("pending", true);
        return value;
    }

    private static JSONObject read(InputStream stream) throws IOException, JSONException {
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        byte[] buffer = new byte[1024];
        int size;
        while ((size = stream.read(buffer)) != -1) {
            if (result.size() + size > 16_384) throw new IOException();
            result.write(buffer, 0, size);
        }
        return new JSONObject(new String(result.toByteArray(), StandardCharsets.UTF_8));
    }
}
