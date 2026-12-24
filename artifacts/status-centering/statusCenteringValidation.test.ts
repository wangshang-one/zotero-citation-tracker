// Retired: unread counts are native text; ring-relative metrics no longer apply.
import { assert } from "chai";
import {
  renderStatusCell,
  TRACKING_COLUMN_STYLE,
} from "../../src/modules/trackingColumn";

interface CaptureWindow {
  DOMRect: typeof DOMRect;
  browsingContext: {
    currentWindowGlobal: {
      drawSnapshot(
        rect: DOMRect,
        scale: number,
        background: string,
      ): Promise<ImageBitmap>;
    };
  };
  IOUtils: {
    makeDirectory(
      path: string,
      options: { ignoreExisting: boolean },
    ): Promise<void>;
    writeUTF8(path: string, text: string): Promise<unknown>;
    write(path: string, bytes: Uint8Array): Promise<unknown>;
  };
  PathUtils: { join(...parts: string[]): string };
  atob(value: string): string;
}

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function ink(
  pixels: Uint8ClampedArray,
  stride: number,
  rect: Bounds,
  scale: number,
  threshold: number,
) {
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  let weight = 0,
    weightedX = 0,
    weightedY = 0;
  for (
    let y = Math.floor(rect.y * scale);
    y < Math.ceil((rect.y + rect.height) * scale);
    y++
  ) {
    for (
      let x = Math.floor(rect.x * scale);
      x < Math.ceil((rect.x + rect.width) * scale);
      x++
    ) {
      const index = (y * stride + x) * 4;
      const coverage =
        255 - (pixels[index] + pixels[index + 1] + pixels[index + 2]) / 3;
      weight += coverage;
      weightedX += coverage * (x + 0.5);
      weightedY += coverage * (y + 0.5);
      if (coverage < threshold) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return {
    x: (left + right + 1) / 2 - rect.x * scale,
    y: (top + bottom + 1) / 2 - rect.y * scale,
    massX: weightedX / weight - rect.x * scale,
    massY: weightedY / weight - rect.y * scale,
    width: right - left + 1,
    height: bottom - top + 1,
  };
}

// eslint-disable-next-line mocha/no-pending-tests -- Retired ring-only audit, retained as historical evidence.
describe.skip("Citation Status actual-size centering audit", function () {
  this.timeout(60000);

  it("measures native DOM rendering at actual size and fractional pixel positions", async function () {
    const window = Zotero.getMainWindow();
    const runtime = window as unknown as CaptureWindow;
    const document = window.document;
    const html = "http://www.w3.org/1999/xhtml";
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile);
    assert.equal(profile.leafName, "profile");
    assert.equal(profile.parent!.leafName, "test");
    assert.equal(profile.parent!.parent!.leafName, ".scaffold");
    const output = runtime.PathUtils.join(
      profile.parent!.parent!.path,
      "status-centering",
    );
    await runtime.IOUtils.makeDirectory(output, { ignoreExisting: true });
    const host = document.createElementNS(html, "div") as HTMLElement;
    host.style.cssText =
      "position:fixed;left:0;top:0;width:560px;height:540px;background:white;color:black;z-index:2147483647;font:12px Arial;";
    const title = document.createElementNS(html, "div");
    title.textContent =
      "18 CSS px: digit / ring / combined; phases 0, .25, .5, .75";
    host.append(title);
    const labels = [
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "10",
      "11",
      "18",
      "28",
      "88",
      "99",
      "99+",
    ];
    const phases = [0, 0.25, 0.5, 0.75];
    const entries: Array<{
      label: string;
      phase: number;
      digit: Element;
      ring: Element;
    }> = [];
    for (const [row, label] of labels.entries()) {
      const caption = document.createElementNS(html, "div") as HTMLElement;
      caption.textContent = label;
      caption.style.cssText = `position:absolute;left:10px;top:${32 + row * 30}px;`;
      host.append(caption);
      for (const [column, phase] of phases.entries()) {
        const parts: Element[] = [];
        for (const part of [0, 1, 2]) {
          const cell = renderStatusCell(document, {
            kind: "unread",
            label,
            tooltip: "",
            sortKey: "0",
          });
          cell.style.setProperty("--citation-status-color", "black");
          cell.style.position = "absolute";
          cell.style.width = cell.style.height = "18px";
          cell.style.left = `${60 + column * 120 + part * 32 + phase}px`;
          cell.style.top = `${30 + row * 30 + phase}px`;
          if (part === 0) cell.querySelector("path")!.remove();
          if (part === 1) cell.querySelector("text")!.remove();
          host.append(cell);
          parts.push(cell);
        }
        entries.push({ label, phase, digit: parts[0], ring: parts[1] });
      }
    }
    document.documentElement!.append(host);
    try {
      const hostRect = host.getBoundingClientRect();
      const bounds = (element: Element): Bounds => {
        const rect = element.getBoundingClientRect();
        assert.equal(rect.width, 18);
        assert.equal(rect.height, 18);
        return {
          x: rect.x - hostRect.x,
          y: rect.y - hostRect.y,
          width: rect.width,
          height: rect.height,
        };
      };
      const rows: unknown[] = [];
      const violations: unknown[] = [];
      const scales = [
        ...new Set([1, 1.25, 1.5, 1.75, 2, 2.5, 3, window.devicePixelRatio]),
      ].sort((a, b) => a - b);
      for (const scale of scales) {
        const bitmap =
          await runtime.browsingContext.currentWindowGlobal.drawSnapshot(
            new runtime.DOMRect(
              hostRect.x,
              hostRect.y,
              hostRect.width,
              hostRect.height,
            ),
            scale,
            "white",
          );
        const canvas = document.createElementNS(
          html,
          "canvas",
        ) as HTMLCanvasElement;
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext(
          "2d",
        ) as unknown as CanvasRenderingContext2D;
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const pixels = context.getImageData(
          0,
          0,
          canvas.width,
          canvas.height,
        ).data;
        for (const entry of entries)
          for (const threshold of [16, 64, 128, 192]) {
            const digit = ink(
              pixels,
              canvas.width,
              bounds(entry.digit),
              scale,
              threshold,
            );
            const ring = ink(
              pixels,
              canvas.width,
              bounds(entry.ring),
              scale,
              threshold,
            );
            const dx = digit.x - ring.x,
              dy = digit.y - ring.y;
            const row = {
              label: entry.label,
              phase: entry.phase,
              scale,
              threshold,
              dx,
              dy,
              cssDx: dx / scale,
              cssDy: dy / scale,
              massDx: (digit.massX - ring.massX) / scale,
              massDy: (digit.massY - ring.massY) / scale,
              digit,
              ring,
            };
            rows.push(row);
            // Predeclared criterion: at 25% ink coverage, neither axis may
            // exceed one device pixel or half a CSS pixel. Other thresholds
            // expose anti-alias sensitivity, not a post-hoc pass criterion.
            if (
              threshold === 64 &&
              (!Number.isFinite(dx) ||
                !Number.isFinite(dy) ||
                Math.abs(dx) > 1.001 ||
                Math.abs(dy) > 1.001 ||
                Math.abs(dx / scale) > 0.501 ||
                Math.abs(dy / scale) > 0.501)
            )
              violations.push(row);
          }
        const encoded = canvas.toDataURL("image/png").split(",")[1];
        const bytes = Uint8Array.from(runtime.atob(encoded), (char) =>
          char.charCodeAt(0),
        );
        await runtime.IOUtils.write(
          runtime.PathUtils.join(output, `scale-${scale}.png`),
          bytes,
        );
      }
      await runtime.IOUtils.writeUTF8(
        runtime.PathUtils.join(output, "measurements.json"),
        JSON.stringify(
          {
            devicePixelRatio: window.devicePixelRatio,
            userAgent: window.navigator.userAgent,
            iconCssSize: 18,
            scales,
            rows,
            violations,
          },
          null,
          2,
        ),
      );
      const style = document.createElementNS(html, "style");
      style.textContent = TRACKING_COLUMN_STYLE;
      host.append(style);
      for (const selected of [false, true]) {
        host.className = selected ? "row selected" : "row";
        host.style.background = selected ? "#3875d7" : "#1f1f1f";
        host.style.color = "white";
        for (const cell of host.querySelectorAll<HTMLElement>(
          '[data-citation-tracker-column="true"]',
        ))
          cell.style.setProperty("--citation-status-color", "#2ea66a");
        const bitmap =
          await runtime.browsingContext.currentWindowGlobal.drawSnapshot(
            new runtime.DOMRect(
              hostRect.x,
              hostRect.y,
              hostRect.width,
              hostRect.height,
            ),
            window.devicePixelRatio,
            "white",
          );
        const canvas = document.createElementNS(
          html,
          "canvas",
        ) as HTMLCanvasElement;
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext(
          "2d",
        ) as unknown as CanvasRenderingContext2D;
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const bytes = Uint8Array.from(
          runtime.atob(canvas.toDataURL("image/png").split(",")[1]),
          (char) => char.charCodeAt(0),
        );
        await runtime.IOUtils.write(
          runtime.PathUtils.join(
            output,
            selected ? "native-selected.png" : "native-dark.png",
          ),
          bytes,
        );
      }
      assert.equal(
        violations.length,
        0,
        `Actual-size centering violations; see ${output}/measurements.json`,
      );
    } finally {
      host.remove();
    }
  });
});
