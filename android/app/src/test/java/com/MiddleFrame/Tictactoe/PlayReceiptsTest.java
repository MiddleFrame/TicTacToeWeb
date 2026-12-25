package com.MiddleFrame.Tictactoe;

import static org.junit.Assert.*;
import android.app.Application;
import com.android.billingclient.api.Purchase;
import com.getcapacitor.JSObject;
import java.util.Arrays;
import java.util.Collections;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(application = Application.class, sdk = 28)
public final class PlayReceiptsTest {
    private static final String PRODUCT = "tttp_pass_ice_v1";
    private static final String OWNER = "fixture-only";

    private static Purchase purchase(String id, int state, String binding, String pkg) throws JSONException {
        return new Purchase(new JSONObject().put("packageName", pkg)
            .put("productId", id).put("purchaseToken", "test-token")
            .put("purchaseState", state).put("obfuscatedAccountId", binding).toString(), "");
    }

    private static Purchase base() throws JSONException {
        return purchase(PRODUCT, 0, OWNER, BuildConfig.APPLICATION_ID);
    }

    @Test
    public void successfulReceiptsAreKeptOutOfTheWebView() throws Exception {
        PlayReceipts.Batch batch = new PlayReceipts.Batch(Collections.singletonList(base()), OWNER, PRODUCT);
        assertEquals(1, batch.items.length());
        assertEquals("test-token", batch.items.getJSONObject(0).getString("token"));
        JSONObject entry = new JSONObject().put("product", PRODUCT).put("status", "active").put("token", "test-token");
        JSONObject response = new JSONObject().put("owner", "account").put("results", new JSONArray().put(entry));
        JSObject view = PlayReceipts.response("account", batch, response);
        assertEquals("checked", view.getString("status"));
        assertEquals("active", view.getJSONObject("products").getString(PRODUCT));
        assertFalse(view.toString().contains("test-token"));
        assertThrows(JSONException.class, () -> PlayReceipts.response("other", batch, response));
        entry.put("product", "tttp_pass_stone_v1");
        assertThrows(JSONException.class, () -> PlayReceipts.response("account", batch, response));
    }

    @Test
    public void mixedRestoreKeepsPendingAndRetryDelayWithoutPassingTokens() throws Exception {
        Purchase pending = purchase("tttp_pass_air_v1", 4, OWNER, BuildConfig.APPLICATION_ID);
        PlayReceipts.Batch batch = new PlayReceipts.Batch(Arrays.asList(pending, base()), OWNER, null);
        assertEquals(1, batch.items.length());
        JSONObject entry = new JSONObject().put("product", PRODUCT).put("status", "active");
        JSONObject response = new JSONObject().put("owner", "account").put("results", new JSONArray().put(entry));
        JSObject view = PlayReceipts.response("account", batch, response);
        assertTrue(view.getBoolean("pending"));
        assertFalse(view.toString().contains("test-token"));
        JSObject retry = PlayReceipts.retry(429, "125");
        assertEquals(429, retry.getInt("httpStatus"));
        assertEquals("125", retry.getString("retryAfter"));
    }

    @Test
    public void pendingItemsAndAnotherAccountCannotGrantEvenLocally() throws Exception {
        Purchase pending = purchase(PRODUCT, 4, OWNER, BuildConfig.APPLICATION_ID);
        assertEquals(Purchase.PurchaseState.PENDING, pending.getPurchaseState());
        PlayReceipts.Batch batch = new PlayReceipts.Batch(Collections.singletonList(pending), OWNER, PRODUCT);
        assertEquals(0, batch.items.length());
        assertEquals("pending", batch.fallback);
        PlayReceipts.Batch other = new PlayReceipts.Batch(Collections.singletonList(base()), "other", null);
        assertEquals(0, other.items.length());
        assertEquals("purchase-account", other.fallback);
    }

    @Test
    public void restoreSkipsLegacyPurchasesOtherPackagesAndUnrelatedUpdates() throws Exception {
        PlayReceipts.Batch batch = new PlayReceipts.Batch(Arrays.asList(
            purchase("betatest_bundle", 0, OWNER, BuildConfig.APPLICATION_ID),
            purchase(PRODUCT, 0, OWNER, "wrong.package"),
            base()
        ), OWNER, null);
        assertEquals(1, batch.items.length());
        assertEquals(PRODUCT, batch.items.getJSONObject(0).getString("product"));
        assertEquals(0, new PlayReceipts.Batch(Collections.singletonList(base()), OWNER, "tttp_pass_fire_v1").items.length());
    }
}
