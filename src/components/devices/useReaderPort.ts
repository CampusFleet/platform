"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { requestEspPort, serialSupport, type SerialSupport } from "@/lib/device-setup/web-serial";
import type { SerialPortLike } from "@/lib/device-setup/serial";
import type { ReaderLink } from "@/lib/rfid-reader/shared/link";
import type { CardRead, ReaderInfo } from "@/lib/rfid-reader/shared/protocol";
import { connectReader } from "@/lib/rfid-reader/shared/setup-flow";

export interface SeenCard extends CardRead {
  at: number;
}

/**
 * The board on the USB port (Web Serial) and the reader link over it. Keeps the board's setup session open
 * (a STATUS every 10 s) so card taps come to this screen and are not sent to the server.
 */
export function useReaderPort() {
  const [support, setSupport] = useState<SerialSupport | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [link, setLink] = useState<ReaderLink | null>(null);
  const [info, setInfo] = useState<ReaderInfo | null>(null);
  const [sawDoorDisplay, setSawDoorDisplay] = useState(false);
  const [lastCard, setLastCard] = useState<SeenCard | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const portRef = useRef<SerialPortLike | null>(null);
  const linkRef = useRef<ReaderLink | null>(null);
  const busyRef = useRef(false);

  useEffect(() => setSupport(serialSupport()), []);

  const addLog = useCallback((line: string) => setLog((l) => [...l.slice(-199), line]), []);

  const attach = useCallback((next: ReaderLink | null, nextInfo: ReaderInfo | null) => {
    linkRef.current = next;
    setLink(next);
    setInfo(nextInfo);
    setSawDoorDisplay(Boolean(next?.sawDoorDisplay()));
  }, []);

  useEffect(() => {
    if (!link) return;
    const off = link.onCard((card) => setLastCard({ ...card, at: Date.now() }));
    const keepAlive = setInterval(() => {
      if (busyRef.current) return;
      link.status(3000).catch(() => {});
    }, 10_000);
    return () => {
      off();
      clearInterval(keepAlive);
    };
  }, [link]);

  /** Must run inside a click: the browser shows its port picker. */
  const connect = useCallback(async (): Promise<{ info: ReaderInfo | null; link: ReaderLink } | null> => {
    setConnecting(true);
    try {
      const port = portRef.current ?? (await requestEspPort());
      if (!port) return null;
      portRef.current = port;
      await linkRef.current?.close().catch(() => {});
      const { link: l, info: i } = await connectReader(port, { onLog: addLog });
      attach(l, i);
      return { link: l, info: i };
    } finally {
      setConnecting(false);
    }
  }, [addLog, attach]);

  /** Close the link but keep the port (the flasher needs the port to itself). */
  const release = useCallback(async () => {
    await linkRef.current?.close().catch(() => {});
    attach(null, null);
  }, [attach]);

  const disconnect = useCallback(async () => {
    await release();
    portRef.current = null;
    setLastCard(null);
  }, [release]);

  /** Runs `fn` without the keep-alive STATUS getting in its way (one request at a time on the link). */
  const exclusive = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    busyRef.current = true;
    try {
      return await fn();
    } finally {
      busyRef.current = false;
    }
  }, []);

  useEffect(() => {
    const serial = typeof navigator !== "undefined" ? (navigator as unknown as { serial?: EventTarget }).serial : undefined;
    const onGone = (e: Event) => {
      if ((e.target as unknown) === portRef.current) void disconnect();
    };
    serial?.addEventListener("disconnect", onGone);
    return () => {
      serial?.removeEventListener("disconnect", onGone);
      void linkRef.current?.close().catch(() => {});
    };
  }, [disconnect]);

  return { support, connecting, link, info, setInfo, attach, sawDoorDisplay, lastCard, clearCard: () => setLastCard(null), log, addLog, connect, release, disconnect, exclusive, port: portRef };
}
