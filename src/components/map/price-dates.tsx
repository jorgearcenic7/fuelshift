import { useEffect, useState } from "react";
import type { MitecoManifest } from "@/data/miteco";
import { priceDateLabel } from "@/domain/station-period";
import { formatRetrievedAt } from "@/lib/format";

let publication:
  | Promise<{ time: string; retrieved: string } | null>
  | undefined;
function readPublication() {
  publication ??= fetch("/data/publication.json", { cache: "no-cache" })
    .then(async (response) => {
      if (!response.ok) return null;
      const value = await response.json();
      const time = value?.published_at;
      const retrieved = value?.sources?.miteco?.retrieved_at;
      return typeof time === "string" &&
        Number.isFinite(Date.parse(time)) &&
        typeof retrieved === "string"
        ? { time, retrieved }
        : null;
    })
    .catch(() => null);
  return publication;
}
export function PriceDates({ manifest }: { manifest: MitecoManifest }) {
  const [receipt, setReceipt] =
    useState<Awaited<ReturnType<typeof readPublication>>>(null);
  useEffect(() => {
    let active = true;
    void readPublication().then((value) => {
      if (active) setReceipt(value);
    });
    return () => {
      active = false;
    };
  }, []);
  const reported = manifest.source.reported_at;
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Madrid",
  }).format(new Date());
  const label = priceDateLabel(reported.local, today);
  return (
    <div className="text-muted text-xs leading-5">
      <p>
        Precios del conjunto comunicados a MITECO{" "}
        {label ?? "el " + reported.raw}
        {label && " (" + reported.raw + ")"}.
      </p>
      <p>Consulta oficial {formatRetrievedAt(manifest.retrieved_at)}.</p>
      <p>
        Publicación de FuelShift{" "}
        {receipt?.retrieved === manifest.retrieved_at
          ? formatRetrievedAt(receipt.time)
          : "sin fecha verificada"}
        .
      </p>
      <p>La fuente no indica cuándo comunicó el precio esta estación.</p>
    </div>
  );
}
