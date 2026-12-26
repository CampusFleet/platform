"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Cpu, Eye, EyeOff, KeyRound, Lock, RefreshCw, ShieldCheck, Usb, Wifi } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, LinkButton, PageHeader, Skeleton, cn } from "@/components/ui";
import { SERIAL_HELP } from "@/lib/device-setup/web-serial";
import { WIFI_MODE, wifiPasswordProblem, type ReaderStatus, type WifiNetwork, type WifiResult } from "@/lib/rfid-reader/shared/protocol";
import {
  ONLINE_PROBLEM_TEXT,
  SETUP_ERROR_TEXT,
  firmwareNeed,
  installReaderFirmware,
  sendBusKey,
  waitUntilOnline,
  type BusKeyResult,
  type FirmwareNeed,
  type SetupError,
} from "@/lib/rfid-reader/shared/setup-flow";
import { BEFORE_POWER_CHECKS, FEEDBACK_LEGEND, IN_THE_BUS, PARTS_LIST } from "@/lib/rfid-reader/shared/wiring";
import type { DeviceBusRow, DevicesResponse } from "@/lib/devices/api-types";
import { loadDevices, readerSetupApi } from "./api";
import { SetupVideo } from "./SetupVideo";
import { useReaderPort } from "./useReaderPort";
import { WiringGuide } from "./ReaderWiringGuide";

type Step = "prepare" | "wire" | "connect" | "firmware" | "wifi" | "key" | "test" | "done";

const STEPS: { id: Step; label: string }[] = [
  { id: "prepare", label: "Parts" },
  { id: "wire", label: "Wiring" },
  { id: "connect", label: "Connect" },
  { id: "firmware", label: "Firmware" },
  { id: "wifi", label: "Bus Wi-Fi" },
  { id: "key", label: "Bus key" },
  { id: "test", label: "Test" },
  { id: "done", label: "Done" },
];

const NEED_TEXT: Record<Exclude<FirmwareNeed, { needed: false }>["reason"], string> = {
  none: "This board has no CampusFleet reader firmware yet.",
  door_display: "This board runs the door display firmware. Installing the reader firmware replaces it.",
  old: "This board runs an older reader firmware.",
  protocol: "This board runs a reader firmware that is too old to set up.",
  reinstall: "Install the firmware again.",
};

const WIFI_TEXT: Record<WifiResult["status"], string> = {
  CONNECTED: "Connected.",
  NOT_FOUND: "The reader cannot see this Wi-Fi. Is the bus hotspot or router on and close by?",
  WRONG_PASSWORD: "Wrong password. Check it and try again.",
  FAILED: "Could not connect. Try again, or try another Wi-Fi.",
  TIMEOUT: "The Wi-Fi did not answer in time. Try again.",
  SAVED_NOT_TESTED: "Saved. The reader connects when it sees this Wi-Fi.",
};

const signal = (rssi: number) => (rssi >= -60 ? "Strong" : rssi >= -72 ? "Good" : "Weak");

const errorText = (e: unknown) => {
  const code = (e as SetupError)?.code;
  return (code && SETUP_ERROR_TEXT[code] && (e as Error).message) || (e as Error)?.message || "Something went wrong. Try again.";
};

/** /developer/devices/rfid/[busId]: set up one bus's RFID reader over USB, step by step (developer only). */
export function ReaderSetupView({ busId }: { busId: number }) {
  const port = useReaderPort();
  const [data, setData] = useState<DevicesResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("prepare");
  const [error, setError] = useState<string | null>(null);
  const [need, setNeed] = useState<FirmwareNeed>({ needed: false });
  const [progress, setProgress] = useState<number | null>(null);
  const [working, setWorking] = useState(false);
  const [keyResult, setKeyResult] = useState<BusKeyResult | null>(null);

  useEffect(() => {
    loadDevices({ busId })
      .then(setData)
      .catch((e) => setLoadError((e as Error).message));
  }, [busId]);

  const bus: DeviceBusRow | null = useMemo(() => data?.buses.find((b) => b.busId === busId) ?? null, [data, busId]);
  const firmware = data?.readerFirmware ?? null;
  const ready = data?.ready.readers ?? false;
  const video = data?.readerVideo ?? null;
  const index = STEPS.findIndex((s) => s.id === step);

  const go = (s: Step) => {
    setError(null);
    setStep(s);
  };

  const connect = async () => {
    setError(null);
    try {
      const r = await port.connect();
      if (!r) return;
      if (r.info && r.info.chip !== 1) throw Object.assign(new Error(SETUP_ERROR_TEXT.WRONG_CHIP), { code: "WRONG_CHIP" });
      const n = firmwareNeed(r.info, firmware, { sawDoorDisplay: r.link.sawDoorDisplay() });
      setNeed(n);
      if (n.needed && !firmware) throw Object.assign(new Error(SETUP_ERROR_TEXT.NO_FIRMWARE), { code: "NO_FIRMWARE" });
    } catch (e) {
      setError(errorText(e));
    }
  };

  const install = async () => {
    if (!firmware || !port.port.current) return;
    setError(null);
    setWorking(true);
    setProgress(0);
    try {
      await port.release();
      const { link, info } = await installReaderFirmware(port.port.current, firmware, readerSetupApi, { onProgress: setProgress, onLog: port.addLog });
      port.attach(link, info);
      setNeed({ needed: false });
      go("wifi");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setWorking(false);
      setProgress(null);
    }
  };

  if (loadError) return <Alert tone="danger">{loadError}</Alert>;
  if (!data) return <Skeleton className="h-96 rounded-2xl max-w-3xl mx-auto" />;
  if (!bus) {
    return (
      <Card className="max-w-3xl mx-auto">
        <p className="text-sm text-foreground">Bus not found.</p>
        <LinkButton href="/developer/devices" variant="secondary" className="mt-3">
          Back to devices
        </LinkButton>
      </Card>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <PageHeader
        back={
          <Link href="/developer/devices" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground min-h-11">
            <ArrowLeft aria-hidden className="w-4 h-4" /> Devices
          </Link>
        }
        title={`Set up Bus ${bus.busNumber}'s reader`}
        description={bus.reader ? `This bus has a reader (${bus.reader.deviceId}). Setting up a new one replaces it.` : "About 5 minutes with the board on a USB cable."}
      />

      <ol className="flex gap-1 overflow-x-auto pb-1" aria-label="Setup steps">
        {STEPS.filter((s) => s.id !== "firmware" || need.needed || step === "firmware").map((s, i) => {
          const at = STEPS.findIndex((x) => x.id === s.id);
          const state = at < index ? "done" : at === index ? "now" : "next";
          return (
            <li key={s.id} aria-current={state === "now" ? "step" : undefined} className="shrink-0">
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 h-9 px-3 rounded-xl text-xs font-medium border",
                  state === "now" && "bg-primary text-primary-foreground border-primary",
                  state === "done" && "bg-success-soft text-success border-success/30",
                  state === "next" && "bg-card text-muted-foreground border-border"
                )}
              >
                {state === "done" ? <CheckCircle2 aria-hidden className="w-3.5 h-3.5" /> : <span aria-hidden>{i + 1}</span>}
                {s.label}
              </span>
            </li>
          );
        })}
      </ol>

      {!ready && (
        <Alert tone="warning" title="Database update needed">
          Setups cannot finish until migration 20270203_rfid_reader_setup.sql is applied. You can still wire and test the reader.
        </Alert>
      )}
      {error && <Alert tone="danger">{error}</Alert>}

      {step === "prepare" && (
        <Card className="space-y-4">
          <CardHeader icon={<Cpu className="w-5 h-5" />} title="What you need" />
          <ul className="list-disc pl-5 space-y-1 text-sm text-foreground">
            {PARTS_LIST.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          {video && <SetupVideo video={video} compact />}
          <Button onClick={() => go("wire")}>Next: wiring</Button>
        </Card>
      )}

      {step === "wire" && (
        <Card className="space-y-4">
          <CardHeader title="Wire the reader" subtitle="Unplug the board while you wire. Follow the drawing one wire at a time." />
          <WiringGuide />
          <Alert tone="warning" title="Before you plug in the USB cable">
            <ul className="list-disc pl-5 space-y-1">
              {BEFORE_POWER_CHECKS.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </Alert>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => go("prepare")}>
              Back
            </Button>
            <Button onClick={() => go("connect")}>Next: connect</Button>
          </div>
        </Card>
      )}

      {step === "connect" && (
        <Card className="space-y-4">
          <CardHeader icon={<Usb className="w-5 h-5" />} title="Connect the board" subtitle="Plug the ESP32 into this computer or phone with a USB data cable." />
          {port.support && port.support !== "ok" ? (
            <Alert tone="warning">{SERIAL_HELP[port.support]}</Alert>
          ) : (
            <ul className="list-disc pl-5 space-y-1 text-sm text-foreground">
              <li>On a phone, use a USB OTG cable or adapter. Some Xiaomi, Oppo, Vivo and Realme phones need OTG turned on in Settings.</li>
              <li>In the list that opens, pick the board (CP210x, CH340 or USB serial).</li>
              <li>No board in the list? Try another cable: many cables only charge.</li>
            </ul>
          )}
          {port.link ? (
            <BoardSummary info={port.info} need={need} />
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => go("wire")}>
              Back
            </Button>
            {!port.link ? (
              <Button onClick={connect} loading={port.connecting} disabled={port.support !== "ok"}>
                {!port.connecting && <Usb aria-hidden className="w-4 h-4" />}
                Connect the board
              </Button>
            ) : need.needed ? (
              <Button onClick={() => go("firmware")}>Next: install firmware</Button>
            ) : (
              <Button onClick={() => go("wifi")}>Next: bus Wi-Fi</Button>
            )}
            {port.link && (
              <Button variant="ghost" onClick={() => void port.disconnect()}>
                Disconnect
              </Button>
            )}
          </div>
        </Card>
      )}

      {step === "firmware" && firmware && (
        <Card className="space-y-4">
          <CardHeader title={`Install firmware ${firmware.version}`} subtitle={need.needed ? NEED_TEXT[need.reason] : "The board runs the published firmware."} />
          <p className="text-sm text-muted-foreground">Takes about 30 seconds. Keep the cable plugged in. The board's saved Wi-Fi and key stay.</p>
          {progress !== null && (
            <div>
              <div className="h-3 rounded-full bg-subtle overflow-hidden" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Installing the firmware">
                <div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${progress}%` }} />
              </div>
              <p className="text-xs text-muted-foreground mt-1 tabular-nums">{progress}%</p>
            </div>
          )}
          {error && error === SETUP_ERROR_TEXT.NO_BOOTLOADER && (
            <Alert tone="info" title="Start the installer by hand">
              Hold the BOOT button, tap EN, let go of BOOT, then press Install again.
            </Alert>
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => go("connect")} disabled={working}>
              Back
            </Button>
            <Button onClick={install} loading={working}>
              Install
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Firmware from{" "}
            <a href={firmware.notesUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              the CampusFleet RFID reader release
            </a>
            , checked against its SHA-256 before it is sent to the board.
          </p>
        </Card>
      )}

      {step === "wifi" && port.link && (
        <WifiStep port={port} onDone={() => go("key")} onBack={() => go("connect")} />
      )}

      {step === "key" && port.link && (
        <KeyStep
          busNumber={bus.busNumber}
          ready={ready}
          onDone={(r) => {
            setKeyResult(r);
            go("test");
          }}
          run={() =>
            port.exclusive(async () => {
              const fresh = await port.link!.hello(6000);
              if (!fresh) throw Object.assign(new Error(SETUP_ERROR_TEXT.NO_ANSWER), { code: "NO_ANSWER" });
              port.setInfo(fresh);
              return sendBusKey(port.link!, fresh, busId, readerSetupApi);
            })
          }
        />
      )}

      {step === "test" && port.link && <TestStep port={port} keyResult={keyResult} onDone={() => go("done")} />}

      {step === "done" && (
        <Card className="space-y-4">
          <CardHeader icon={<CheckCircle2 className="w-5 h-5" />} title={`Bus ${bus.busNumber}'s reader is ready`} subtitle="Unplug it and fit it in the bus." />
          <ul className="list-disc pl-5 space-y-1 text-sm text-foreground">
            {IN_THE_BUS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <div>
            <p className="text-sm font-semibold text-foreground mb-1">What the reader shows</p>
            <dl className="grid grid-cols-1 sm:grid-cols-[minmax(0,14rem)_1fr] gap-x-3 gap-y-1 text-sm">
              {FEEDBACK_LEGEND.map((f) => (
                <React.Fragment key={f.pattern}>
                  <dt className="font-medium text-foreground">{f.pattern}</dt>
                  <dd className="text-muted-foreground">{f.meaning}</dd>
                </React.Fragment>
              ))}
            </dl>
          </div>
          <p className="text-sm text-muted-foreground">Taps mark students on board once the transport engineer switches RFID on for this bus.</p>
          <div className="flex flex-wrap gap-2">
            <LinkButton href="/developer/devices">Back to devices</LinkButton>
          </div>
        </Card>
      )}
    </div>
  );
}

function BoardSummary({ info, need }: { info: ReturnType<typeof useReaderPort>["info"]; need: FirmwareNeed }) {
  if (!info) {
    return (
      <Alert tone="info" title="Board connected">
        {need.needed ? NEED_TEXT[need.reason] : "No reader firmware answered."}
      </Alert>
    );
  }
  return (
    <div className="rounded-xl border border-border bg-subtle p-3 space-y-2">
      <p className="text-sm font-semibold text-foreground">
        {info.chipName} · <span className="font-mono">{info.mac}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Badge tone="neutral">Firmware {info.firmwareVersion}</Badge>
        {info.readerOk ? <Badge tone="green">Card reader working</Badge> : <Badge tone="amber">Card reader not answering</Badge>}
        {info.setUp ? <Badge tone="brand">Set up for Bus {info.busNumber}</Badge> : <Badge>Not set up</Badge>}
        {info.wifiSaved && <Badge tone={info.wifiConnected ? "green" : "neutral"}>Wi-Fi {info.wifiConnected ? "connected" : "saved"}</Badge>}
      </div>
      {!info.readerOk && <p className="text-xs text-muted-foreground">Check the RC522 wires (3.3V, GND, SDA, SCK, MOSI, MISO, RST). The board looks for it every 10 seconds; you can carry on.</p>}
      {need.needed && <p className="text-xs text-muted-foreground">{NEED_TEXT[need.reason]}</p>}
    </div>
  );
}

function WifiStep({ port, onDone, onBack }: { port: ReturnType<typeof useReaderPort>; onDone: () => void; onBack: () => void }) {
  const info = port.info;
  const [networks, setNetworks] = useState<WifiNetwork[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [ssid, setSsid] = useState(info?.ssid || "");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<WifiResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const keep = Boolean(info?.wifiSaved && info.wifiConnected && info.ssid);

  const scan = useCallback(async () => {
    setScanning(true);
    setError(null);
    try {
      setNetworks(await port.exclusive(() => port.link!.scanWifi()));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setScanning(false);
    }
  }, [port]);

  useEffect(() => {
    if (!keep) void scan();
    // first visit only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pwProblem = wifiPasswordProblem(password);
  const save = async (mode: number) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await port.exclusive(() => port.link!.setWifi(ssid.trim(), password, mode));
      setResult(r);
      if (r.saved && (r.status === "CONNECTED" || r.status === "SAVED_NOT_TESTED")) onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-4">
      <CardHeader icon={<Wifi className="w-5 h-5" />} title="Bus Wi-Fi" subtitle="The reader sends taps over the bus's router or hotspot. The password goes to the board over the cable only." />
      {keep && (
        <Alert tone="success" title={`Connected to ${info!.ssid}`} action={<Button onClick={onDone}>Keep this Wi-Fi</Button>}>
          The board already has a working Wi-Fi. Keep it, or pick another below.
        </Alert>
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">Wi-Fi the board can see</p>
        <Button variant="ghost" size="sm" onClick={() => void scan()} loading={scanning}>
          {!scanning && <RefreshCw aria-hidden className="w-4 h-4" />}
          Scan again
        </Button>
      </div>
      {networks === null ? (
        scanning ? <Skeleton className="h-24 rounded-xl" /> : null
      ) : networks.length === 0 ? (
        <p className="text-sm text-muted-foreground">No Wi-Fi found. Turn on the bus hotspot, or type its name below.</p>
      ) : (
        <ul className="space-y-2" role="listbox" aria-label="Wi-Fi networks">
          {networks.map((n) => (
            <li key={n.ssid}>
              <button
                type="button"
                role="option"
                aria-selected={ssid === n.ssid}
                onClick={() => setSsid(n.ssid)}
                className={cn(
                  "w-full flex items-center justify-between gap-2 rounded-xl border p-3 min-h-11 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  ssid === n.ssid ? "border-primary bg-brand-50/60 dark:bg-brand-950/30" : "border-border bg-card hover:bg-subtle"
                )}
              >
                <span className="text-sm font-medium text-foreground truncate">{n.ssid}</span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground shrink-0">
                  {n.secure && <Lock aria-label="Password protected" className="w-3.5 h-3.5" />}
                  {signal(n.rssi)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Field label="Wi-Fi name">
        <Input value={ssid} onChange={(e) => setSsid(e.target.value)} autoComplete="off" spellCheck={false} maxLength={32} />
      </Field>
      <Field label="Password" error={password ? pwProblem : null} hint="Leave empty for an open Wi-Fi.">
        <div className="relative">
          <Input type={show ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" className="pr-12" />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? "Hide password" : "Show password"}
            className="absolute right-1 top-1/2 -translate-y-1/2 h-9 w-9 inline-flex items-center justify-center rounded-lg text-muted-foreground hover:bg-subtle"
          >
            {show ? <EyeOff aria-hidden className="w-4 h-4" /> : <Eye aria-hidden className="w-4 h-4" />}
          </button>
        </div>
      </Field>
      {error && <Alert tone="danger">{error}</Alert>}
      {result && result.status !== "CONNECTED" && result.status !== "SAVED_NOT_TESTED" && (
        <Alert
          tone="warning"
          action={
            <Button variant="secondary" size="sm" onClick={() => void save(WIFI_MODE.SAVE_ONLY)} disabled={busy}>
              Save without testing
            </Button>
          }
        >
          {WIFI_TEXT[result.status]} Not at the bus? Save it now; the reader connects in the bus.
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onBack} disabled={busy}>
          Back
        </Button>
        <Button onClick={() => void save(WIFI_MODE.TEST)} loading={busy} disabled={!ssid.trim() || Boolean(pwProblem)}>
          {busy ? "Connecting… (up to 15 s)" : "Connect"}
        </Button>
      </div>
    </Card>
  );
}

function KeyStep({ busNumber, ready, run, onDone }: { busNumber: number; ready: boolean; run: () => Promise<BusKeyResult>; onDone: (r: BusKeyResult) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(await run());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-4">
      <CardHeader icon={<KeyRound className="w-5 h-5" />} title={`Send Bus ${busNumber}'s key`} />
      <p className="flex items-start gap-2 text-sm text-foreground">
        <ShieldCheck aria-hidden className="w-5 h-5 shrink-0 text-success" />
        <span>CampusFleet makes a new key for this reader and locks it so only this board can open it. Nobody sees the key, and the bus's old reader stops working.</span>
      </p>
      {error && <Alert tone="danger">{error}</Alert>}
      <Button onClick={() => void start()} loading={busy} disabled={!ready}>
        {error ? "Try again" : "Send the key"}
      </Button>
    </Card>
  );
}

function TestStep({ port, keyResult, onDone }: { port: ReturnType<typeof useReaderPort>; keyResult: BusKeyResult | null; onDone: () => void }) {
  const [status, setStatus] = useState<ReaderStatus | null>(null);
  const [state, setState] = useState<"waiting" | "online" | "problem">("waiting");
  const [problem, setProblem] = useState<string | null>(null);

  const check = useCallback(async () => {
    setState("waiting");
    setProblem(null);
    const r = await port.exclusive(() => waitUntilOnline(port.link!, { onStatus: setStatus }));
    if (r.online) setState("online");
    else {
      setState("problem");
      setProblem(ONLINE_PROBLEM_TEXT[r.problem]);
    }
  }, [port]);

  useEffect(() => {
    void check();
    // first visit only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Card className="space-y-4">
      <CardHeader title="Test the reader" />
      {keyResult && (
        <Alert tone="success" title={`Key version ${keyResult.keyVersion} saved on the board`}>
          {keyResult.replacedReader ? `Bus ${keyResult.busNumber}'s old reader (${keyResult.replacedReader}) stopped working. ` : ""}
          {keyResult.movedFromBus ? `This board was on Bus ${keyResult.movedFromBus} before; it is on Bus ${keyResult.busNumber} now.` : ""}
        </Alert>
      )}
      <div className="rounded-xl border border-border p-3 space-y-1">
        <p className="text-sm font-semibold text-foreground">
          {state === "online" ? "The reader reaches CampusFleet." : state === "waiting" ? "Checking that the reader reaches CampusFleet…" : "Not reaching CampusFleet yet."}
        </p>
        {status && (
          <p className="text-xs text-muted-foreground">
            Wi-Fi {status.wifiConnected ? `connected (${signal(status.rssi)})` : "not connected"} · last report {status.lastServerCode ? `HTTP ${status.lastServerCode}` : "none yet"}
          </p>
        )}
        {problem && <p className="text-sm text-danger">{problem}</p>}
        {state === "problem" && (
          <Button variant="secondary" size="sm" onClick={() => void check()}>
            Check again
          </Button>
        )}
      </div>
      <div className="rounded-xl border border-border p-3">
        <p className="text-sm font-semibold text-foreground">Tap any card on the reader</p>
        {port.lastCard ? (
          <p className="text-sm text-success mt-1">
            Card <span className="font-mono">{port.lastCard.uid}</span> read. Taps while connected to this screen only reach the screen.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground mt-1">The reader beeps and the card number shows here.</p>
        )}
      </div>
      {state === "online" ? (
        <Button onClick={onDone}>Finish</Button>
      ) : (
        <div className="space-y-2">
          <Button variant="secondary" onClick={onDone}>
            Finish without the check
          </Button>
          <p className="text-xs text-muted-foreground">Not at the bus? The reader has its key and connects when it sees the bus Wi-Fi. Check it later on the readers page.</p>
        </div>
      )}
    </Card>
  );
}
