import { apiParseJson, apiFetchText, apiAcceptStatus } from "../api/httpClient";
import { useEffect, useState } from "react";
import { issueMachineEnrollmentRaw, revokeMachineEnrollmentRaw } from "../api/machineApi";
import { useProductAuth } from "../auth/ProductAuthGate";
import { useStoreSelector } from "../store";
import { needsMachineSetup } from "./machineReady";

export interface IssuedMachineEnrollment {
  token: string;
  machine_id: string;
  display_name: string;
  expires_in_seconds: number;
  expires_at_ms: number;
  origin: string;
}

export function useMachineSetupController() {
  const { me } = useProductAuth();
  const machines = useStoreSelector((snapshot) => snapshot.machines);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [issued, setIssued] = useState<{
    token: string;
    machine_id: string;
    display_name: string;
    expires_in_seconds: number;
    expires_at_ms: number;
    origin: string;
  } | null>(null);

  useEffect(() => {
    if (!issued) return;
    if (!needsMachineSetup(machines)) setWaiting(false);
  }, [issued, machines]);

  useEffect(() => {
    if (!issued) return;
    setNowMs(Date.now());
    const timer = globalThis.setInterval(() => setNowMs(Date.now()), 1000);
    return () => globalThis.clearInterval(timer);
  }, [issued]);

  const create = (): void => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const name = displayName.trim();
    void issueMachineEnrollmentRaw({
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify(name ? { display_name: name } : {}),
    })
      .then(async (response) => {
        const text = await apiFetchText(response, true);
        if (!response.ok) throw new Error(text || response.statusText);
        if (!text) apiAcceptStatus(response);
        return text
          ? (apiParseJson(response,text) as {
              token: string;
              machine_id: string;
              display_name: string;
              expires_in_seconds: number;
            })
          : null;
      })
      .then((body) => {
        if (!body?.token) throw new Error("Enrollment token missing");
        setIssued({
          token: body.token,
          machine_id: body.machine_id,
          display_name: body.display_name,
          expires_in_seconds: body.expires_in_seconds,
          expires_at_ms: Date.now() + body.expires_in_seconds * 1000,
          origin: globalThis.location.origin,
        });
        setWaiting(true);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Could not create machine");
      })
      .finally(() => setBusy(false));
  };

  const abandon = (): void => {
    if (busy || !issued) return;
    const token = issued.token;
    setBusy(true);
    setError(null);
    void revokeMachineEnrollmentRaw({
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({ token }),
    })
      .then(async (response) => {
        if (response.ok) { apiAcceptStatus(response); return; }
        const text = await apiFetchText(response);
        throw new Error(text || response.statusText);
      })
      .then(() => {
        setIssued(null);
        setWaiting(false);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Could not discard enrollment code");
      })
      .finally(() => setBusy(false));
  };

  const command = issued ? `cowboy register ${issued.origin}` : "";
  const backgroundCommand = issued ? `${command} --background` : "";

  return {
    me,
    machines,
    settingsOpen,
    setSettingsOpen,
    displayName,
    setDisplayName,
    busy,
    error,
    waiting,
    nowMs,
    issued,
    command,
    backgroundCommand,
    create,
    abandon,
  };
}
