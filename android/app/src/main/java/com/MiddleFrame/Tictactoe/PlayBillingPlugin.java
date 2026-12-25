package com.MiddleFrame.Tictactoe;

import android.os.Handler;
import android.os.Looper;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;

@CapacitorPlugin(name = "PlayBilling")
public final class PlayBillingPlugin extends Plugin {
    private static final int OK = BillingClient.BillingResponseCode.OK;
    private static final int OWNED = BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private Request current;
    private volatile boolean closed;

    private enum Action { PRICE, BUY, RESTORE }

    @PluginMethod
    public void offers(PluginCall call) {
        begin(call, Action.PRICE);
    }

    @PluginMethod
    public void buy(PluginCall call) {
        begin(call, Action.BUY);
    }

    @PluginMethod
    public void restore(PluginCall call) {
        begin(call, Action.RESTORE);
    }

    private void begin(PluginCall call, Action action) {
        main.post(() -> {
            if (closed || current != null) {
                call.reject(closed ? "store-unavailable" : "store-busy");
                return;
            }
            current = new Request(call, action);
            current.run(current::start);
        });
    }

    @Override
    protected void handleOnDestroy() {
        closed = true;
        Runnable destroy = () -> {
            if (current != null) current.finish(null, "store-unavailable");
            io.shutdownNow();
        };
        if (Looper.myLooper() == main.getLooper()) destroy.run();
        else main.post(destroy);
        super.handleOnDestroy();
    }

    private final class Request implements BillingClientStateListener {
        private final PluginCall call;
        private final Action action;
        private final String selected;
        private final String binding;
        private final String owner;
        private final PlayReceipts receipts = new PlayReceipts();
        private final Runnable timeout = () -> finish(null, "store-timeout");
        private BillingClient client;
        private boolean checkout;
        private boolean submitted;

        Request(PluginCall call, Action action) {
            this.call = call;
            this.action = action;
            selected = action == Action.BUY ? call.getString("product") : null;
            binding = call.getString("binding");
            owner = call.getString("owner");
        }

        void run(Runnable task) {
            if (closed || current != this) return;
            try {
                task.run();
            } catch (RuntimeException error) {
                finish(null, "store-unavailable");
            }
        }

        private void later(Runnable task) {
            if (!closed) main.post(() -> run(task));
        }

        private void deadline(long millis) {
            main.removeCallbacks(timeout);
            main.postDelayed(timeout, millis);
        }

        void finish(JSObject response, String error) {
            if (current != this) return;
            current = null;
            main.removeCallbacks(timeout);
            receipts.cancel();
            try {
                if (client != null) client.endConnection();
            } finally {
                if (response == null) call.reject(error);
                else call.resolve(response);
            }
        }

        void start() {
            if ((action == Action.BUY && !PlayReceipts.product(selected)) ||
               (action != Action.PRICE && (binding == null || !binding.matches("[A-Za-z0-9_-]{43}") ||
                   owner == null || owner.isBlank() || owner.length() > 64))) {
                finish(null, "store-input");
                return;
            }
            client = BillingClient.newBuilder(getContext().getApplicationContext())
                .setListener((result, purchases) -> later(() -> updated(result.getResponseCode(), purchases)))
                .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
                .enableAutoServiceReconnection()
                .build();
            deadline(15000);
            client.startConnection(this);
        }

        @Override
        public void onBillingSetupFinished(BillingResult result) {
            later(() -> {
                if (result.getResponseCode() != OK) finish(null, "store-unavailable");
                else if (action == Action.RESTORE) queryOwned();
                else queryProducts();
            });
        }

        @Override
        public void onBillingServiceDisconnected() {
            later(() -> {
                if (!checkout && !submitted) finish(null, "store-unavailable");
            });
        }

        private void queryOwned() {
            checkout = false;
            deadline(15000);
            QueryPurchasesParams params = QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build();
            client.queryPurchasesAsync(params, (result, purchases) -> later(() -> {
                if (result.getResponseCode() == OK) verify(purchases);
                else finish(null, "store-unavailable");
            }));
        }

        private void queryProducts() {
            JSONArray ids = selected == null ? call.getArray("products") : new JSONArray().put(selected);
            if (ids == null || ids.length() == 0 || ids.length() > 7) {
                finish(null, "store-input");
                return;
            }
            List<QueryProductDetailsParams.Product> list = new ArrayList<>();
            for (int i = 0; i < ids.length(); i++) {
                String id = ids.optString(i);
                if (!PlayReceipts.product(id)) {
                    finish(null, "store-input");
                    return;
                }
                list.add(QueryProductDetailsParams.Product.newBuilder().setProductId(id)
                    .setProductType(BillingClient.ProductType.INAPP).build());
            }
            QueryProductDetailsParams request = QueryProductDetailsParams.newBuilder().setProductList(list).build();
            client.queryProductDetailsAsync(request, (result, data) -> later(() -> {
                if (result.getResponseCode() == OK) details(data.getProductDetailsList());
                else finish(null, "store-unavailable");
            }));
        }

        private void details(List<ProductDetails> products) {
            JSObject prices = new JSObject();
            for (ProductDetails details : products) {
                List<ProductDetails.OneTimePurchaseOfferDetails> offers = details.getOneTimePurchaseOfferDetailsList();
                if (offers == null || !PlayReceipts.product(details.getProductId())) continue;
                for (ProductDetails.OneTimePurchaseOfferDetails offer : offers) {
                    if (!"permanent".equals(offer.getPurchaseOptionId()) || offer.getOfferId() != null ||
                        offer.getPreorderDetails() != null || offer.getRentalDetails() != null || offer.getOfferToken() == null) continue;
                    if (details.getProductId().equals(selected)) {
                        checkout(details, offer);
                        return;
                    }
                    prices.put(details.getProductId(), offer.getFormattedPrice());
                }
            }
            if (selected == null) finish(prices, null);
            else finish(null, "item-unavailable");
        }

        private void checkout(ProductDetails details, ProductDetails.OneTimePurchaseOfferDetails offer) {
            if (!offer.getFormattedPrice().equals(call.getString("price"))) {
                finish(null, "price-changed");
                return;
            }
            BillingFlowParams.ProductDetailsParams item = BillingFlowParams.ProductDetailsParams.newBuilder()
                .setProductDetails(details).setOfferToken(offer.getOfferToken()).build();
            BillingFlowParams flow = BillingFlowParams.newBuilder().setObfuscatedAccountId(binding)
                .setProductDetailsParamsList(Collections.singletonList(item)).build();
            checkout = true;
            deadline(180000);
            int code = client.launchBillingFlow(getActivity(), flow).getResponseCode();
            if (code != OK) updated(code, null);
        }

        private void updated(int code, List<Purchase> purchases) {
            if (!checkout || submitted) return;
            checkout = false;
            if (code == BillingClient.BillingResponseCode.USER_CANCELED) finish(PlayReceipts.status("cancelled"), null);
            else if (code == OWNED) queryOwned();
            else if (code == OK && purchases != null) verify(purchases);
            else finish(null, "store-unavailable");
        }

        private void verify(List<Purchase> purchases) {
            if (submitted) return;
            submitted = true;
            PlayReceipts.Batch batch;
            try {
                batch = new PlayReceipts.Batch(purchases, binding, selected);
            } catch (JSONException error) {
                finish(null, "purchase-invalid");
                return;
            }
            deadline(30000);
            android.content.Context context = getContext().getApplicationContext();
            io.execute(() -> {
                try {
                    JSObject response = receipts.verify(context, owner, batch, selected == null);
                    later(() -> finish(response, null));
                } catch (Exception error) {
                    later(() -> finish(null, "verify-later"));
                }
            });
        }
    }
}
