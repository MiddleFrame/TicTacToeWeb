package com.MiddleFrame.Tictactoe;

import static org.junit.Assert.*;
import android.app.Application;
import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.lang.reflect.Proxy;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(application = Application.class, sdk = 28)
public final class SecureSessionPluginTest {
    private static final class Result extends PluginCall {
        boolean done;
        String rejected;
        JSObject data;

        Result() {
            super(null, "SecureSession", "fixture", "getToken", new JSObject());
        }

        @Override public void resolve(JSObject result) { done = true; data = result; }
        @Override public void resolve() { done = true; }
        @Override public void reject(String message) { rejected = message; }
    }

    @Test
    public void aFailedCommitCannotExposeAnUnconfirmedReplacementToTheNextRead() {
        AtomicReference<String> value = new AtomicReference<>("prior");
        SharedPreferences.Editor editor = (SharedPreferences.Editor) Proxy.newProxyInstance(
            getClass().getClassLoader(), new Class<?>[] { SharedPreferences.Editor.class },
            (proxy, method, args) -> {
                switch (method.getName()) {
                    case "putString": value.set((String) args[1]); return proxy;
                    case "commit": return false;
                    case "apply": return null;
                    default: throw new AssertionError(method.getName());
                }
            });
        SharedPreferences store = (SharedPreferences) Proxy.newProxyInstance(
            getClass().getClassLoader(), new Class<?>[] { SharedPreferences.class },
            (proxy, method, args) -> {
                switch (method.getName()) {
                    case "getString": return value.get();
                    case "edit": return editor;
                    default: throw new AssertionError(method.getName());
                }
            });
        assertFalse(SecureSessionPlugin.persist(store, "replacement"));
        assertEquals("prior", value.get());
        assertFalse(SecureSessionPlugin.persist(store, null));
        assertEquals("prior", value.get());
    }

    @Test
    public void aFailedReadPreservesTheEncryptedRecordUntilExplicitRemoval() {
        Context context = RuntimeEnvironment.getApplication();
        SharedPreferences store = context.getSharedPreferences("tttp_secure_session", Context.MODE_PRIVATE);
        String unreadable = "AQID";
        assertTrue(store.edit().putString("token", unreadable).commit());
        SecureSessionPlugin plugin = new SecureSessionPlugin() {
            @Override public Context getContext() { return context; }
        };
        Result read = new Result();
        plugin.getToken(read);
        assertFalse(read.done);
        assertEquals("Session token could not be read", read.rejected);
        assertEquals(unreadable, store.getString("token", null));
        Result remove = new Result();
        plugin.removeToken(remove);
        assertTrue(remove.done);
        assertFalse(store.contains("token"));
        Result empty = new Result();
        plugin.getToken(empty);
        assertTrue(empty.done);
        assertTrue(empty.data.isNull("value"));
        assertNull(empty.rejected);
    }
}
