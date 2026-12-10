package com.MiddleFrame.Tictactoe;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import android.app.Application;
import android.view.View;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(application = Application.class, sdk = 28)
public class GameViewportTest {
    public static class ViewportActivity extends GameActivity {
        @Override
        protected void load() {}
    }

    @Test
    public void gameWindowFitsInsideVisibleSystemBarsOnAndroidNine() {
        try (ActivityController<ViewportActivity> controller = Robolectric.buildActivity(ViewportActivity.class)) {
            ViewportActivity activity = controller.get();
            activity.setTheme(R.style.AppTheme_NoActionBarLaunch);
            controller.setup();
            assertNotNull(activity.findViewById(com.getcapacitor.android.R.id.webview));
            View decor = activity.getWindow().getDecorView();
            assertEquals(0, decor.getSystemUiVisibility() & View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
    }
}
