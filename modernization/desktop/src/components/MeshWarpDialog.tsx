import React, { useEffect, useRef, useState } from "react";
import { CornersOut, GridFour, X } from "@phosphor-icons/react";
import { LayerNode, layerExportPngBytes } from "../protocol";

type WarpMode = "perspective" | "mesh";

interface MeshWarpDialogProps {
  open: boolean;
  documentId: string | null;
  incarnation: number;
  layer: LayerNode | null;
  busy: boolean;
  onClose: () => void;
  onCommit: (rgba: Uint8Array, width: number, height: number) => Promise<void>;
}

// 4x4 grid (16 points) normalized in [0..1]x[0..1]
function makeIdentityMesh(): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      pts.push([c / 3, r / 3]);
    }
  }
  return pts;
}

// Cubic Bernstein polynomial
function bernstein(i: number, t: number): number {
  const s = 1 - t;
  if (i === 0) return s * s * s;
  if (i === 1) return 3 * s * s * t;
  if (i === 2) return 3 * s * t * t;
  return t * t * t;
}

function evalBezierPatch(pts: Array<[number, number]>, u: number, v: number): [number, number] {
  let x = 0;
  let y = 0;
  for (let r = 0; r < 4; r++) {
    const bv = bernstein(r, v);
    for (let c = 0; c < 4; c++) {
      const w = bernstein(c, u) * bv;
      const p = pts[r * 4 + c];
      x += p[0] * w;
      y += p[1] * w;
    }
  }
  return [x, y];
}

// Solve 3x3 projective homography mapping unit square -> 4 corners [TL, TR, BR, BL]
function evalPerspectiveQuad(corners: Array<[number, number]>, u: number, v: number): [number, number] {
  // Bilinear projective interpolation matching 4-corner pin warp
  const [x0, y0] = corners[0];
  const [x1, y1] = corners[1];
  const [x2, y2] = corners[2];
  const [x3, y3] = corners[3];
  const x = (1 - u) * (1 - v) * x0 + u * (1 - v) * x1 + u * v * x2 + (1 - u) * v * x3;
  const y = (1 - u) * (1 - v) * y0 + u * (1 - v) * y1 + u * v * y2 + (1 - u) * v * y3;
  return [x, y];
}

function renderWarpedToWebGL(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  mode: WarpMode,
  corners: Array<[number, number]>,
  mesh: Array<[number, number]>
): WebGL2RenderingContext | null {
  const gl = canvas.getContext("webgl2", { premultipliedAlpha: false, preserveDrawingBuffer: true });
  if (!gl) return null;
  const vs = `#version 300 es
  precision highp float;
  layout(location = 0) in vec2 a_pos;
  layout(location = 1) in vec2 a_uv;
  out vec2 v_uv;
  void main() {
    v_uv = a_uv;
    gl_Position = vec4(a_pos.x * 2.0 - 1.0, 1.0 - a_pos.y * 2.0, 0.0, 1.0);
  }`;
  const fs = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  uniform sampler2D u_tex;
  out vec4 outColor;
  void main() { outColor = texture(u_tex, v_uv); }`;

  const mk = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return sh;
  };
  const vsh = mk(gl.VERTEX_SHADER, vs);
  const fsh = mk(gl.FRAGMENT_SHADER, fs);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vsh);
  gl.attachShader(prog, fsh);
  gl.linkProgram(prog);

  const N = 36;
  const verts: number[] = [];
  for (let r = 0; r < N; r++) {
    const v0 = r / N;
    const v1 = (r + 1) / N;
    for (let c = 0; c < N; c++) {
      const u0 = c / N;
      const u1 = (c + 1) / N;
      const ev = (u: number, v: number) =>
        mode === "perspective" ? evalPerspectiveQuad(corners, u, v) : evalBezierPatch(mesh, u, v);
      const p00 = ev(u0, v0);
      const p10 = ev(u1, v0);
      const p11 = ev(u1, v1);
      const p01 = ev(u0, v1);
      verts.push(
        p00[0], p00[1], u0, v0,
        p10[0], p10[1], u1, v0,
        p11[0], p11[1], u1, v1,
        p00[0], p00[1], u0, v0,
        p11[0], p11[1], u1, v1,
        p01[0], p01[1], u0, v1
      );
    }
  }

  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);

  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.useProgram(prog);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(gl.getUniformLocation(prog, "u_tex"), 0);
  gl.drawArrays(gl.TRIANGLES, 0, verts.length / 4);

  // Release GPU resources immediately after draw so pointer-move warps never leak textures/VAOs
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindVertexArray(null);
  gl.useProgram(null);
  gl.deleteTexture(tex);
  gl.deleteBuffer(buf);
  gl.deleteVertexArray(vao);
  gl.deleteShader(vsh);
  gl.deleteShader(fsh);
  gl.deleteProgram(prog);
  return gl;
}

export const MeshWarpDialog: React.FC<MeshWarpDialogProps> = ({
  open,
  documentId,
  incarnation,
  layer,
  busy,
  onClose,
  onCommit,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [mode, setMode] = useState<WarpMode>("perspective");
  const [corners, setCorners] = useState<Array<[number, number]>>([
    [0.08, 0.08],
    [0.92, 0.08],
    [0.92, 0.92],
    [0.08, 0.92],
  ]);
  const [mesh, setMesh] = useState<Array<[number, number]>>(() => makeIdentityMesh());
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      setCorners([[0.05, 0.05], [0.95, 0.05], [0.95, 0.95], [0.05, 0.95]]);
      setMesh(makeIdentityMesh());
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open || !documentId || !layer) return;
    const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    if (!isTauri) return;
    let alive = true;
    let url: string | null = null;
    void layerExportPngBytes(documentId, incarnation, layer.id).then(({ png, width, height }) => {
      if (!alive) return;
      setDims({ w: width, h: height });
      const copy = new Uint8Array(png.byteLength);
      copy.set(png);
      url = URL.createObjectURL(new Blob([copy], { type: "image/png" }));
      const img = new Image();
      img.onload = () => {
        if (!alive) return;
        imgRef.current = img;
        if (canvasRef.current) {
          renderWarpedToWebGL(canvasRef.current, img, mode, corners, mesh);
        }
      };
      img.src = url;
    });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [open, documentId, incarnation, layer?.id]);

  useEffect(() => {
    if (open && imgRef.current && canvasRef.current) {
      renderWarpedToWebGL(canvasRef.current, imgRef.current, mode, corners, mesh);
    }
  }, [open, mode, corners, mesh]);

  if (!open || !layer) return null;

  const activePts = mode === "perspective" ? corners : mesh;

  const applyPreset = (kind: "reset" | "arch" | "wave" | "bulge") => {
    if (kind === "reset") {
      setCorners([[0.05, 0.05], [0.95, 0.05], [0.95, 0.95], [0.05, 0.95]]);
      setMesh(makeIdentityMesh());
      return;
    }
    setMode("mesh");
    const next = makeIdentityMesh().map(([x, y]): [number, number] => {
      if (kind === "arch") {
        const lift = Math.sin(x * Math.PI) * 0.18;
        return [x, Math.max(0.02, Math.min(0.98, y - lift + 0.08))];
      }
      if (kind === "wave") {
        return [x, Math.max(0.02, Math.min(0.98, y + Math.sin(x * Math.PI * 2) * 0.1))];
      }
      const dx = x - 0.5;
      const dy = y - 0.5;
      return [0.5 + dx * 1.18, 0.5 + dy * 1.18];
    });
    setMesh(next);
  };

  const handleCommit = async () => {
    const img = imgRef.current;
    if (!img || dims.w < 1 || dims.h < 1) return;
    const off = document.createElement("canvas");
    off.width = dims.w;
    off.height = dims.h;
    const gl = renderWarpedToWebGL(off, img, mode, corners, mesh);
    if (!gl) return;
    const flipped = new Uint8Array(dims.w * dims.h * 4);
    gl.readPixels(0, 0, dims.w, dims.h, gl.RGBA, gl.UNSIGNED_BYTE, flipped);
    const out = new Uint8Array(dims.w * dims.h * 4);
    const stride = dims.w * 4;
    for (let y = 0; y < dims.h; y++) {
      out.set(flipped.subarray((dims.h - 1 - y) * stride, (dims.h - y) * stride), y * stride);
    }
    await onCommit(out, dims.w, dims.h);
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      style={{ width: 820, maxWidth: "calc(100vw - 32px)" }}
      aria-labelledby="warp-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="warp-title" className="dialog-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {mode === "perspective" ? <CornersOut size={17} weight="duotone" aria-hidden="true" /> : <GridFour size={17} weight="duotone" aria-hidden="true" />}
          Perspective &amp; Bézier Mesh Warp — {layer.name}
        </h2>
        <button type="button" className="icon-btn" aria-label="Close Warp dialog" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div className="segmented-mini">
            <button type="button" className={mode === "perspective" ? "is-active" : ""} onClick={() => setMode("perspective")}>
              Perspective 4-Corner Pin
            </button>
            <button type="button" className={mode === "mesh" ? "is-active" : ""} onClick={() => setMode("mesh")}>
              4×4 Bézier Mesh Warp
            </button>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="btn btn-secondary btn-xs" onClick={() => applyPreset("arch")}>Arch</button>
            <button type="button" className="btn btn-secondary btn-xs" onClick={() => applyPreset("wave")}>Wave</button>
            <button type="button" className="btn btn-secondary btn-xs" onClick={() => applyPreset("bulge")}>Bulge</button>
            <button type="button" className="btn btn-secondary btn-xs" onClick={() => applyPreset("reset")}>Reset</button>
          </div>
        </div>

        <div
          style={{
            position: "relative",
            width: "100%",
            height: 440,
            borderRadius: 12,
            border: "1px solid var(--border-subtle)",
            background: "#0B0D12",
            overflow: "hidden",
            userSelect: "none",
          }}
          onPointerMove={(e) => {
            if (dragIdx === null) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const nx = Math.max(0.01, Math.min(0.99, (e.clientX - rect.left) / Math.max(1, rect.width)));
            const ny = Math.max(0.01, Math.min(0.99, (e.clientY - rect.top) / Math.max(1, rect.height)));
            if (mode === "perspective") {
              setCorners((prev) => prev.map((p, i) => (i === dragIdx ? [nx, ny] : p)));
            } else {
              setMesh((prev) => prev.map((p, i) => (i === dragIdx ? [nx, ny] : p)));
            }
          }}
          onPointerUp={() => setDragIdx(null)}
          onPointerLeave={() => setDragIdx(null)}
        >
          <canvas ref={canvasRef} width={760} height={440} style={{ width: "100%", height: "100%", display: "block" }} />
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
          >
            {mode === "perspective" ? (
              <polygon
                points={corners.map(([x, y]) => `${x * 100},${y * 100}`).join(" ")}
                fill="none"
                stroke="#38BDF8"
                strokeWidth="0.4"
                strokeDasharray="1.2 0.8"
              />
            ) : (
              <>
                {[0, 1, 2, 3].map((r) => (
                  <polyline
                    key={`r-${r}`}
                    fill="none"
                    stroke="rgba(56,189,248,0.65)"
                    strokeWidth="0.3"
                    points={[0, 1, 2, 3].map((c) => `${mesh[r * 4 + c][0] * 100},${mesh[r * 4 + c][1] * 100}`).join(" ")}
                  />
                ))}
                {[0, 1, 2, 3].map((c) => (
                  <polyline
                    key={`c-${c}`}
                    fill="none"
                    stroke="rgba(56,189,248,0.65)"
                    strokeWidth="0.3"
                    points={[0, 1, 2, 3].map((r) => `${mesh[r * 4 + c][0] * 100},${mesh[r * 4 + c][1] * 100}`).join(" ")}
                  />
                ))}
              </>
            )}
          </svg>
          {activePts.map(([px, py], i) => (
            <button
              key={i}
              type="button"
              aria-label={`Warp handle ${i + 1}`}
              onPointerDown={(e) => {
                e.stopPropagation();
                setDragIdx(i);
              }}
              style={{
                position: "absolute",
                left: `${px * 100}%`,
                top: `${py * 100}%`,
                transform: "translate(-50%, -50%)",
                width: 14,
                height: 14,
                borderRadius: 999,
                background: dragIdx === i ? "#38BDF8" : "#FFFFFF",
                border: "2px solid #0F172A",
                boxShadow: "0 2px 6px rgba(0,0,0,0.5)",
                cursor: "grab",
                padding: 0,
              }}
            />
          ))}
        </div>
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void handleCommit()}>
          {busy ? "Warping…" : "Commit Warp to Layer"}
        </button>
      </div>
    </dialog>
  );
};
