package com.MiddleFrame.Tictactoe;

import static org.junit.Assert.assertEquals;
import static org.robolectric.Shadows.shadowOf;
import android.app.Application;
import android.os.Looper;
import com.yodo1.mas.reward.Yodo1MasRewardAd;
import com.yodo1.mas.reward.Yodo1MasRewardAdListener;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.LooperMode;

@RunWith(RobolectricTestRunner.class)
@Config(application = Application.class, sdk = 28)
@LooperMode(LooperMode.Mode.PAUSED)
public class RewardedAdCallbacksTest {
    private static class Owner extends RewardedAdsPlugin {
        final List<String> events = new ArrayList<>();

        @Override
        public void onRewardAdEarned(Yodo1MasRewardAd ad) {
            events.add("earned");
        }

        @Override
        public void onRewardAdClosed(Yodo1MasRewardAd ad) {
            events.add("closed");
        }
    }

    @Test
    public void clickAndDismissalDoNotForwardAnEarnedReward() {
        Owner owner = new Owner();
        Yodo1MasRewardAdListener listener = new RewardedAdCallbacks(owner);
        listener.onRewardAdClicked(null);
        listener.onRewardAdClosed(null);
        assertEquals(List.of("closed"), owner.events);
        listener.onRewardAdEarned(null);
        listener.onRewardAdClosed(null);
        assertEquals(List.of("closed", "earned", "closed"), owner.events);
    }

    @Test
    public void destroyedOwnerDropsQueuedAndLateCallbacks() throws Exception {
        Owner owner = new Owner();
        RewardedAdCallbacks listener = new RewardedAdCallbacks(owner);
        queueReward(listener);
        assertEquals(List.of(), owner.events);
        shadowOf(Looper.getMainLooper()).idle();
        assertEquals(List.of("earned"), owner.events);
        queueReward(listener);
        owner.handleOnDestroy();
        shadowOf(Looper.getMainLooper()).idle();
        listener.onRewardAdClosed(null);
        assertEquals(List.of("earned"), owner.events);
    }

    private static void queueReward(Yodo1MasRewardAdListener listener) throws Exception {
        FutureTask<Void> callback = new FutureTask<>(() -> listener.onRewardAdEarned(null), null);
        new Thread(callback).start();
        callback.get(10, TimeUnit.SECONDS);
    }
}
