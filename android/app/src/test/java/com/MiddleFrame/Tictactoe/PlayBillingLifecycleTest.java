package com.MiddleFrame.Tictactoe;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;
import android.app.Application;
import android.content.pm.PackageInfo;
import android.os.Handler;
import android.os.Looper;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerWebSettings;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;
import org.robolectric.annotation.LooperMode;
import org.robolectric.shadows.ShadowWebView;

@RunWith(RobolectricTestRunner.class)
@Config(application = Application.class, sdk = 28, shadows = PlayBillingLifecycleTest.LocalServiceWorker.class)
@LooperMode(LooperMode.Mode.PAUSED)
public class PlayBillingLifecycleTest {
    @Implements(ServiceWorkerController.class)
    public static class LocalServiceWorker {
        @Implementation
        public static ServiceWorkerController getInstance() {
            return new ServiceWorkerController() {
                @Override public ServiceWorkerWebSettings getServiceWorkerWebSettings() { throw new UnsupportedOperationException(); }
                @Override public void setServiceWorkerClient(ServiceWorkerClient client) { assertNotNull(client); }
            };
        }
    }

    private static class Call extends PluginCall {
        final List<String> replies = new ArrayList<>();

        Call(String method) {
            super(null, "PlayBilling", "local", method, new JSObject());
            if (method.equals("offers")) {
                getData().put("products", new JSONArray().put("tttp_pass_regular_v1"));
            } else {
                getData().put("owner", "local-fixture");
                getData().put("binding", "a".repeat(43));
            }
        }

        @Override public void resolve(JSObject data) { replies.add("resolved"); }
        @Override public void reject(String reason) { replies.add(reason); }
    }

    private ActivityController<GameActivity> controller;

    private PluginHandle open() {
        PackageInfo web = new PackageInfo();
        web.packageName = "com.google.android.webview";
        web.versionName = "130.0.0.0";
        ShadowWebView.setCurrentWebViewPackage(web);
        controller = Robolectric.buildActivity(GameActivity.class).setup();
        PluginHandle billing = controller.get().getBridge().getPlugin("PlayBilling");
        assertNotNull(billing);
        return billing;
    }

    @After
    public void close() {
        if (controller != null) {
            controller.pause().stop().destroy();
            controller = null;
        }
    }

    private static Call send(PluginHandle billing, String method) throws Exception {
        Call call = new Call(method);
        billing.invoke(method, call);
        return call;
    }

    private static void drain() {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(35));
    }

    @Test
    public void missingStoreCompletesEachLookupOnceWithoutLaunchingAnotherActivity() throws Exception {
        PluginHandle billing = open();
        for (String method : List.of("offers", "restore", "offers")) {
            Call call = send(billing, method);
            drain();
            assertEquals(List.of("store-unavailable"), call.replies);
            assertNull(shadowOf(controller.get()).peekNextStartedActivity());
        }
    }

    @Test
    public void closingBeforeSetupRejectsQueuedAndLateCalls() throws Exception {
        PluginHandle old = open();
        Call first = send(old, "restore");
        close();
        Call late = send(old, "offers");
        drain();
        assertEquals(List.of("store-unavailable"), first.replies);
        assertEquals(List.of("store-unavailable"), late.replies);
    }

    @Test
    public void closingDuringLookupReleasesOnlyTheOldRequest() throws Exception {
        PluginHandle old = open();
        Call first = send(old, "offers");
        Call concurrent = send(old, "restore");
        new Handler(Looper.getMainLooper()).post(() -> {
            assertEquals(List.of("store-busy"), concurrent.replies);
            assertTrue(first.replies.isEmpty());
            close();
            assertEquals(List.of("store-unavailable"), first.replies);
        });
        shadowOf(Looper.getMainLooper()).idle();
        assertNull(controller);
        PluginHandle reopened = open();
        assertNotSame(old.getInstance(), reopened.getInstance());
        Call next = send(reopened, "restore");
        Call overlapping = send(reopened, "offers");
        drain();
        assertEquals(List.of("store-unavailable"), first.replies);
        assertEquals(List.of("store-busy"), concurrent.replies);
        assertEquals(List.of("store-unavailable"), next.replies);
        assertEquals(List.of("store-busy"), overlapping.replies);
    }
}
