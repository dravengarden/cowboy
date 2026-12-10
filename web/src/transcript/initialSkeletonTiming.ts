import { UI_MOTION } from "../ui/tokens/designTokens";

type Schedule = (ms: number, callback: () => void) => () => void;

const scheduleTimer: Schedule = (ms, callback) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};

/** One reader's cold-load timeline. The minimum starts when React commits the
 * visible skeleton, not when its reveal timer fires during a busy frame. */
export function initialSkeletonTiming(
  setVisible: (visible: boolean) => void,
  schedule: Schedule = scheduleTimer,
) {
  let loading = false;
  let visible = false;
  let minimumElapsed = false;
  let cancelReveal: (() => void) | undefined;
  let cancelMinimum: (() => void) | undefined;

  const hide = () => {
    visible = false;
    minimumElapsed = false;
    setVisible(false);
  };

  return {
    update(nextLoading: boolean) {
      loading = nextLoading;
      if (loading) {
        if (!visible && !cancelReveal) {
          cancelReveal = schedule(UI_MOTION.asyncSpinnerDelayMs, () => {
            cancelReveal = undefined;
            visible = true;
            setVisible(true);
          });
        }
      } else {
        cancelReveal?.();
        cancelReveal = undefined;
        // A reveal that has not committed is not yet visible to the user.
        if (visible && (minimumElapsed || !cancelMinimum)) hide();
      }
    },
    committedVisible() {
      if (!visible || minimumElapsed || cancelMinimum) return;
      cancelMinimum = schedule(UI_MOTION.asyncSpinnerMinMs, () => {
        cancelMinimum = undefined;
        minimumElapsed = true;
        if (!loading) hide();
      });
    },
    dispose() {
      cancelReveal?.();
      cancelMinimum?.();
    },
  };
}
