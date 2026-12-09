import { useEffect, useRef, useState } from "react";
import { useServices } from "../services";
import { buildUpgradeHandoffPrompt, type UpgradeHandoffTarget } from "./upgradesModel";

export interface UpgradeHandoff {
  onCopy: (target: UpgradeHandoffTarget) => void;
  feedback: { prompt: string; copied: boolean } | null;
}

/** Late clipboard responses may not overwrite a newer action or a closed view. */
export function useUpgradeHandoff(): UpgradeHandoff {
  const { clipboard } = useServices();
  const [feedback, setFeedback] = useState<UpgradeHandoff["feedback"]>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );
  return {
    feedback,
    onCopy(target) {
      const prompt = buildUpgradeHandoffPrompt(target);
      const request = ++generation.current;
      setFeedback(null);
      void clipboard
        .copyText(prompt)
        .catch(() => false)
        .then((copied) => {
          if (request === generation.current) setFeedback({ prompt, copied });
        });
    },
  };
}
