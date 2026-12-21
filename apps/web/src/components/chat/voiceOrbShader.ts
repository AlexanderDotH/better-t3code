export type VoiceOrbVisual =
  | "starting"
  | "ready"
  | "hearing"
  | "sending"
  | "working"
  | "muted"
  | "error";

export const VOICE_ORB_FRAME_INTERVAL_MS = 1000 / 30;
/** At rest the currents move well under a pixel per frame, so fewer frames look the same. */
export const VOICE_ORB_IDLE_FRAME_INTERVAL_MS = 1000 / 20;
export const VOICE_ORB_TRANSITION_MS = 600;
export const VOICE_ORB_LEVEL_THRESHOLD = 0.04;
/** The sphere's share of the canvas; the rest is room for its glow. */
const VOICE_ORB_RADIUS = 0.5;

/**
 * The time between two frames, or null when the last frame stands still. Speech, a level above the
 * threshold and a state change younger than VOICE_ORB_TRANSITION_MS draw at the full rate. At rest
 * the currents keep drifting at the idle rate. A muted or failed orb and reduced motion hold still.
 */
export function voiceOrbFrameInterval(input: {
  readonly visual: VoiceOrbVisual;
  readonly level: number;
  readonly sinceTransitionMs: number;
  readonly reducedMotion: boolean;
}): number | null {
  if (input.reducedMotion) return null;
  if (input.sinceTransitionMs < VOICE_ORB_TRANSITION_MS) return VOICE_ORB_FRAME_INTERVAL_MS;
  if (input.visual === "muted" || input.visual === "error") return null;
  return input.visual === "hearing" || input.level > VOICE_ORB_LEVEL_THRESHOLD
    ? VOICE_ORB_FRAME_INTERVAL_MS
    : VOICE_ORB_IDLE_FRAME_INTERVAL_MS;
}

/** Whether the next frame is due; the 2 ms slack absorbs rAF jitter on 60 Hz displays. */
export function voiceOrbFrameDue(
  now: number,
  lastFrameAt: number | null,
  intervalMs: number,
): boolean {
  return lastFrameAt === null || now - lastFrameAt >= intervalMs - 2;
}

export function resolveVoiceOrbVisual(input: {
  readonly phase: "starting" | "ready" | "hearing" | "sending" | "muted" | "error";
  readonly agentWorking: boolean;
}): VoiceOrbVisual {
  if (input.phase === "ready" && input.agentWorking) return "working";
  return input.phase;
}

type Rgb = readonly [number, number, number];

export interface VoiceOrbPalette {
  /** The sphere's shadowed depths. */
  readonly deep: Rgb;
  readonly base: Rgb;
  /** Currents inside the sphere, its core and its glow. */
  readonly accent: Rgb;
  readonly rim: Rgb;
  readonly saturation: number;
  readonly glow: number;
}

const PALETTE: Record<VoiceOrbVisual, VoiceOrbPalette> = {
  starting: {
    deep: [0.07, 0.12, 0.34],
    base: [0.24, 0.42, 0.84],
    accent: [0.5, 0.76, 0.96],
    rim: [0.78, 0.88, 1],
    saturation: 0.6,
    glow: 0.55,
  },
  ready: {
    deep: [0.02, 0.07, 0.38],
    base: [0.08, 0.36, 0.98],
    accent: [0.26, 0.78, 1],
    rim: [0.7, 0.9, 1],
    saturation: 1,
    glow: 0.8,
  },
  hearing: {
    deep: [0.02, 0.09, 0.44],
    base: [0.06, 0.44, 1],
    accent: [0.32, 0.9, 1],
    rim: [0.8, 0.96, 1],
    saturation: 1,
    glow: 1,
  },
  sending: {
    deep: [0.02, 0.09, 0.44],
    base: [0.1, 0.48, 1],
    accent: [0.46, 0.92, 1],
    rim: [0.86, 0.97, 1],
    saturation: 1,
    glow: 1,
  },
  working: {
    deep: [0.07, 0.05, 0.4],
    base: [0.27, 0.3, 0.98],
    accent: [0.6, 0.62, 1],
    rim: [0.82, 0.84, 1],
    saturation: 1,
    glow: 0.7,
  },
  muted: {
    deep: [0.15, 0.18, 0.25],
    base: [0.35, 0.41, 0.51],
    accent: [0.58, 0.64, 0.74],
    rim: [0.8, 0.84, 0.9],
    saturation: 0.3,
    glow: 0.3,
  },
  error: {
    deep: [0.36, 0.03, 0.08],
    base: [0.9, 0.2, 0.24],
    accent: [1, 0.52, 0.42],
    rim: [1, 0.82, 0.78],
    saturation: 1,
    glow: 0.7,
  },
};

export function voiceOrbPalette(visual: VoiceOrbVisual): VoiceOrbPalette {
  return PALETTE[visual];
}

function mixRgb(from: Rgb, to: Rgb, amount: number): Rgb {
  return [
    from[0] + (to[0] - from[0]) * amount,
    from[1] + (to[1] - from[1]) * amount,
    from[2] + (to[2] - from[2]) * amount,
  ];
}

/** Colors cross-fade over the first half of a state change. */
export function blendVoiceOrbPalette(
  from: VoiceOrbPalette,
  to: VoiceOrbPalette,
  sinceTransitionMs: number,
): VoiceOrbPalette {
  const linear = Math.min(1, Math.max(0, sinceTransitionMs / (VOICE_ORB_TRANSITION_MS / 2)));
  if (linear >= 1) return to;
  const amount = linear * linear * (3 - 2 * linear);
  return {
    deep: mixRgb(from.deep, to.deep, amount),
    base: mixRgb(from.base, to.base, amount),
    accent: mixRgb(from.accent, to.accent, amount),
    rim: mixRgb(from.rim, to.rim, amount),
    saturation: from.saturation + (to.saturation - from.saturation) * amount,
    glow: from.glow + (to.glow - from.glow) * amount,
  };
}

export interface VoiceOrbFrame {
  readonly visual: VoiceOrbVisual;
  readonly palette: VoiceOrbPalette;
  /** Seconds of flow; a louder voice makes them pass faster. */
  readonly time: number;
  readonly level: number;
  readonly sinceTransitionMs: number;
}

/**
 * Envelopes of the finite transitions: after a send the sphere dips inward and a ring leaves it;
 * when the agent takes over, one band of light crosses it.
 */
export function voiceOrbEnvelopes(frame: Pick<VoiceOrbFrame, "visual" | "sinceTransitionMs">) {
  const progress = Math.min(1, frame.sinceTransitionMs / VOICE_ORB_TRANSITION_MS);
  const active = progress < 1;
  const sending = active && frame.visual === "sending";
  return {
    pulse: sending ? Math.sin(progress * Math.PI) : 0,
    ring: sending ? progress : 0,
    shimmer: active && frame.visual === "working" ? progress : 0,
  };
}

const css = (color: Rgb) => `rgb(${color.map((value) => Math.round(value * 255)).join(" ")})`;

/** The same sphere in CSS, for when WebGL is unavailable. */
export function voiceOrbCssFallback(visual: VoiceOrbVisual) {
  const { deep, base, accent, rim, glow } = PALETTE[visual];
  return {
    background: [
      `radial-gradient(circle at 32% 26%, rgb(255 255 255 / 0.55) 0, transparent 22%)`,
      `radial-gradient(circle at 50% 50%, color-mix(in srgb, ${css(accent)} 55%, transparent) 0, transparent 46%)`,
      `radial-gradient(circle at 36% 30%, ${css(base)} 0, ${css(deep)} 78%)`,
    ].join(", "),
    boxShadow: [
      `inset 0 0 0 1px color-mix(in srgb, ${css(rim)} 55%, transparent)`,
      `inset -6px -8px 18px color-mix(in srgb, ${css(deep)} 70%, transparent)`,
      `0 0 ${Math.round(28 * glow)}px ${Math.round(6 * glow)}px color-mix(in srgb, ${css(accent)} 42%, transparent)`,
    ].join(", "),
  };
}

const VERTEX_SHADER = `
attribute vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;

const FRAGMENT_SHADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 resolution;
uniform float time;
uniform float level;
uniform float pulse;
uniform float ring;
uniform float shimmer;
uniform float saturation;
uniform float glow;
uniform vec3 deep;
uniform vec3 base;
uniform vec3 accent;
uniform vec3 rim;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amplitude * noise(p);
    p = p * 2.02 + vec2(17.1, 9.2);
    amplitude *= 0.5;
  }
  return value;
}

void main() {
  vec2 uv = gl_FragCoord.xy / resolution * 2.0 - 1.0;
  float d = length(uv);
  float radius = ${VOICE_ORB_RADIUS.toFixed(2)} * (1.0 - pulse * 0.08);
  float edge = 3.0 / resolution.x;
  float body = 1.0 - smoothstep(radius - edge, radius + edge, d);

  float outside = max(d - radius, 0.0);
  float halo = exp(-outside / (0.075 + level * 0.11)) * (0.42 + level * 0.46) * glow;
  halo *= smoothstep(1.0, 0.7, d);
  float ringRadius = radius + 0.03 + ring * 0.4;
  float ringLight = exp(-pow((d - ringRadius) / 0.032, 2.0)) * (1.0 - ring) * step(0.001, ring) * 0.6;

  vec3 color = vec3(0.0);
  if (body > 0.0) {
    vec2 q = uv / radius;
    float z = sqrt(max(0.0, 1.0 - dot(q, q)));
    // The currents bend toward the rim, as seen through a glass ball.
    vec2 p = q * (0.8 + 0.5 * (1.0 - z));
    float t = time * 0.22;
    vec2 warp = vec2(
      fbm(p * 1.1 + vec2(t, -t * 0.7)),
      fbm(p * 1.1 + vec2(-t * 0.8, t * 0.6) + 5.2)
    );
    float field = fbm(p * 0.9 + (warp - 0.5) * 2.2 + vec2(0.0, t * 0.5));
    float currents = smoothstep(0.2, 0.8, field);
    // Lit from the upper left like glass, so the currents never read as a planet's surface.
    float sky = clamp(0.5 + 0.5 * (q.y * 0.8 - q.x * 0.5), 0.0, 1.0);
    color = mix(deep, base, 0.38 + 0.62 * currents);
    color = mix(color, accent, sky * 0.34);
    float veins = fbm(p * 1.4 + (warp - 0.5) * 1.6 + vec2(9.1 + t * 0.4, 3.3));
    float wisp = pow(1.0 - abs(2.0 * veins - 1.0), 4.0);
    color += accent * wisp * (0.2 + level * 0.5);

    vec3 normal = vec3(q, z);
    vec3 light = normalize(vec3(-0.5, 0.6, 0.62));
    color *= 0.6 + 0.52 * clamp(dot(normal, light), 0.0, 1.0);
    color += accent * exp(-dot(q, q) / (0.1 + level * 0.34)) * (0.1 + level * 0.58);

    float fresnel = pow(1.0 - z, 2.6);
    vec2 around = normalize(q + 0.0001);
    color += rim * fresnel * (0.32 + 0.68 * clamp(dot(around, light.xy) * 0.5 + 0.5, 0.0, 1.0));
    color += vec3(0.44, 0.3, 0.96) * fresnel * 0.36 * clamp(dot(around, -light.xy), 0.0, 1.0);

    vec2 window = q - vec2(-0.34, 0.4);
    color += vec3(1.0) * exp(-(window.x * window.x * 5.0 + window.y * window.y * 11.0)) * 0.28;
    vec2 glint = q - vec2(-0.45, 0.51);
    color += vec3(1.0) * exp(-dot(glint, glint) * 90.0) * 0.55;

    float sweep = q.x * 0.8 + q.y * 0.45 - mix(-1.7, 1.7, shimmer);
    color += rim * exp(-sweep * sweep / 0.05) * sin(shimmer * 3.14159) * 0.5;
  }

  float aura = clamp(halo + ringLight, 0.0, 1.0) * 0.85;
  vec3 premultiplied = color * body + accent * aura * (1.0 - body);
  float alpha = body + aura * (1.0 - body);
  float gray = dot(premultiplied, vec3(0.299, 0.587, 0.114));
  gl_FragColor = vec4(mix(vec3(gray), premultiplied, saturation), alpha);
}
`;

/** One small canvas per overlay; the caller owns the frame loop and calls dispose. */
export function createVoiceOrbRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;
  const vertex = gl.createShader(gl.VERTEX_SHADER);
  const fragment = gl.createShader(gl.FRAGMENT_SHADER);
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  const dispose = () => {
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  if (!vertex || !fragment || !program || !buffer) {
    dispose();
    return null;
  }
  gl.shaderSource(vertex, VERTEX_SHADER);
  gl.shaderSource(fragment, FRAGMENT_SHADER);
  gl.compileShader(vertex);
  gl.compileShader(fragment);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.bindAttribLocation(program, 0, "position");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    dispose();
    return null;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.clearColor(0, 0, 0, 0);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const resolution = uniform("resolution");
  const time = uniform("time");
  const level = uniform("level");
  const pulse = uniform("pulse");
  const ring = uniform("ring");
  const shimmer = uniform("shimmer");
  const saturation = uniform("saturation");
  const glow = uniform("glow");
  const deep = uniform("deep");
  const base = uniform("base");
  const accent = uniform("accent");
  const rim = uniform("rim");
  return {
    resize(cssSize: number) {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const pixels = Math.max(1, Math.round(cssSize * ratio));
      if (canvas.width === pixels && canvas.height === pixels) return;
      canvas.width = canvas.height = pixels;
      gl.viewport(0, 0, pixels, pixels);
      gl.uniform2f(resolution, pixels, pixels);
    },
    draw(frame: VoiceOrbFrame) {
      const envelopes = voiceOrbEnvelopes(frame);
      const quiet = frame.visual === "muted" || frame.visual === "error";
      gl.uniform1f(time, frame.time);
      gl.uniform1f(level, quiet ? 0 : frame.level);
      gl.uniform1f(pulse, envelopes.pulse);
      gl.uniform1f(ring, envelopes.ring);
      gl.uniform1f(shimmer, envelopes.shimmer);
      gl.uniform1f(saturation, frame.palette.saturation);
      gl.uniform1f(glow, frame.palette.glow);
      gl.uniform3f(deep, ...frame.palette.deep);
      gl.uniform3f(base, ...frame.palette.base);
      gl.uniform3f(accent, ...frame.palette.accent);
      gl.uniform3f(rim, ...frame.palette.rim);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose,
  };
}
