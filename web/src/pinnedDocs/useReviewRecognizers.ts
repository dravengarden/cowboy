import { useEffect, useState } from "react";
import {
  fetchReviewRecognizers,
  type AdvertisedRecognizersResponse,
} from "../api/pinnedDocsApi";

let cachedRecognizers: AdvertisedRecognizersResponse | null = null;
let inflightRecognizers: Promise<AdvertisedRecognizersResponse> | null = null;

function loadRecognizers(): Promise<AdvertisedRecognizersResponse> {
  if (cachedRecognizers) return Promise.resolve(cachedRecognizers);
  if (!inflightRecognizers) {
    inflightRecognizers = fetchReviewRecognizers()
      .then((res) => {
        cachedRecognizers = res;
        return res;
      })
      .catch(() => ({ scan_cap_bytes: 64 * 1024, recognizers: [] }))
      .finally(() => {
        inflightRecognizers = null;
      });
  }
  return inflightRecognizers;
}

export function useReviewRecognizers(enabled: boolean): AdvertisedRecognizersResponse | null {
  const [advertised, setAdvertised] = useState<AdvertisedRecognizersResponse | null>(
    cachedRecognizers,
  );
  useEffect(() => {
    if (!enabled || advertised) return;
    let active = true;
    void loadRecognizers().then((res) => {
      if (active) setAdvertised(res);
    });
    return () => {
      active = false;
    };
  }, [enabled, advertised]);
  return advertised;
}
