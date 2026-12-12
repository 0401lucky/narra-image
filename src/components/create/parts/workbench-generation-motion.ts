import { MOTION_EASE } from "@/lib/motion";

import type { WORKBENCH_ILLUSTRATIONS } from "../constants";

export type Illustration = (typeof WORKBENCH_ILLUSTRATIONS)[number];
type Theme = Illustration["theme"];
type Sample = (phase: number) => Keyframe;

export const PAGE_SEGMENTS = 7;
export const SEGMENT_WIDTH = 144 / PAGE_SEGMENTS;

const fullTurn = Math.PI * 2;
const wave = (phase: number) => Math.sin(fullTurn * phase);
const arch = (phase: number) => Math.sin(Math.PI * phase);
const pose = (across: number, down: number, degrees = 0) =>
  `translate(${across}px, ${down}px) rotate(${degrees}deg)`;

// 只在创建动画时采样，渲染和暂停交给浏览器。第一帧和末帧使用同一周期的边界。
function frames(count: number, sample: Sample) {
  return Array.from({ length: count + 1 }, (_, i) => sample(i / count));
}

function turnPage(scene: HTMLElement, animations: Animation[]) {
  // 从书脊到纸边逐段抬起。后一段的起点始终跟着前一段的末端。
  const count = PAGE_SEGMENTS;
  const width = SEGMENT_WIDTH;
  const strips: Keyframe[][] = Array.from({ length: count }, () => []);
  const opacity = frames(114, phase => {
    const progress = Math.max(0, Math.min(1, (phase - .23) / .43));
    const turn = .5 - .5 * Math.cos(Math.PI * progress);
    let x = 0, y = 0;
    strips.forEach((strip, index) => {
      const lag = .34 * ((index + .5) / count - .5) * arch(turn);
      const angle = Math.PI * (turn - lag);
      const across = Math.cos(angle);
      const up = -.79 * Math.sin(angle);
      strip.push({
        transform: `translate(${x}px, ${y}px) scaleX(${across}) skewY(${Math.atan(up)}rad) translateX(${-index * width}px)`
      });
      x += width * across;
      y += width * up;
    });
    return { opacity: Math.min(1, arch(progress) ** 2 * 5) };
  });
  const timing = { duration: 7600, iterations: Infinity };
  scene.querySelectorAll('[data-part="strip"]').forEach((strip, i) => {
    animations.push(strip.animate(strips[i], timing));
  });
  const leaf = scene.querySelector('[data-part="leaf"]');
  if (leaf) animations.push(leaf.animate(opacity, timing));
}

function startLoops(scene: HTMLElement, theme: Theme, index: number, total: number) {
  const animations: Animation[] = [];
  // 手机标签页使用 display:none，会销毁 CSS 动画。背景和主体共用可暂停的时间线。
  function alternate(part: string, keyframes: Keyframe[], duration: number, delay = 0) {
    const element = scene.querySelector(`[data-part="${part}"]`);
    if (element) animations.push(element.animate(keyframes, {
      duration, delay, easing: "ease-in-out", iterations: Infinity, direction: "alternate",
    }));
  }
  if (index > 0) {
    alternate("light", [
      { transform: "scale(.92)", opacity: .5 }, { transform: "scale(1.08)", opacity: 1 },
    ], 4500, -index * 2800);
    return animations;
  }
  if (total === 1) {
    alternate("atmosphere", [
      { transform: "scale(1.25) translate(-7%, -4%)" }, { transform: "scale(1.3) translate(8%, 6%)" },
    ], 10000);
  }
  alternate("hills", [{ transform: "translateX(-28px)" }, { transform: "translateX(22px)" }], 12000);

  function loop(part: string | Element, seconds: number, sample: Sample) {
    const element = typeof part === "string" ? scene.querySelector(`[data-part="${part}"]`) : part;
    if (element) animations.push(element.animate(frames(48, sample), { duration: seconds * 1000, iterations: Infinity }));
  }

  // 光点靠近星标时让位给原图上的高光，避免相邻的两个发光中心。
  function flyAlongPath(seconds: number, beats: number[]) {
    const path = scene.querySelector<SVGPathElement>('[data-part="constellation"]');
    if (!path?.getTotalLength || !path.getPointAtLength) return;
    const length = path.getTotalLength();
    loop("trail", seconds, phase => {
      const point = path.getPointAtLength(length * phase);
      const nearest = Math.min(...beats.map(beat => Math.abs(phase - beat)));
      const shimmer = .12 + .84 * Math.min(1, nearest / .06) ** 2;
      return { transform: pose(point.x, point.y), opacity: shimmer * arch(phase) ** .65 };
    });
    scene.querySelectorAll('[data-part="spark"]').forEach((spark, index) => {
      loop(spark, seconds, phase => {
        const glow = (.5 + .5 * Math.cos(fullTurn * (phase - beats[index]))) ** 26;
        return { transform: `scale(${.22 + .8 * glow})`, opacity: .12 + .84 * glow };
      });
    });
  }

  loop("wake", 8.8, phase => ({
    transform: pose(12 * wave(phase), 4 * wave(phase + .25)), opacity: .68 + .24 * wave(phase - .15)
  }));
  if (theme === "whale") {
    loop("float", 10.8, phase => ({
      transform: pose(17 * wave(phase - .17), -12 * wave(phase) - 3 * wave(2 * phase - .08),
        -2.9 * wave(phase + .19) - 1.2 * wave(2 * phase + .13))
    }));
    loop("peduncle", 5.4, phase => ({
      transform: `rotate(${6.5 * wave(phase - .17) - 1.1 * wave(2 * phase + .1)}deg)`
    }));
    loop("tail", 5.4, phase => ({
      transform: `rotate(${12.5 * wave(phase - .32) + 1.6 * wave(2 * phase + .19)}deg)`
    }));
    loop("flipper", 5.4, phase => ({
      transform: `rotate(${2.5 + 5.5 * wave(phase + .04)}deg)`
    }));
    loop("far-fin", 5.4, phase => ({
      transform: `rotate(${7 * wave(phase - .05)}deg)`
    }));
    flyAlongPath(7.9, [.347, .411, .559]);
  } else if (theme === "crane") {
    loop("float", 11.4, phase => ({
      transform: pose(19 * wave(phase - .12), 10 * wave(phase + .2) + 3.2 * wave(3 * phase - .2),
        -2.7 * wave(phase) + 1.3 * wave(3 * phase))
    }));
    loop("near-wing", 3.8, phase => {
      const angle = 20 + 15 * wave(phase) + 3 * wave(2 * phase);
      return { transform: `rotate(15deg) rotateX(${angle}deg) rotate(-15deg)` };
    });
    loop("far-wing", 3.8, phase => {
      const angle = 19 + 13 * wave(phase - .07) + 3 * wave(2 * phase - .14);
      return { transform: `rotate(28deg) rotateX(${angle}deg) rotate(-28deg)` };
    });
    flyAlongPath(6.7, [.623, .7, .548, .403]);
  } else {
    loop("float", 7.8, phase => ({ transform: pose(0, 4 * wave(phase)) }));
    loop("landscape", 12.4, phase => ({
      transform: `translateY(${3 * wave(phase)}px) scale(${.989 + .021 * wave(phase + .2)})`
    }));
    loop("page-sun", 12.4, phase => ({
      transform: pose(10 * wave(phase), 9 + 24 * wave(phase + .25))
    }));
    loop("distant-birds", 9.7, phase => ({
      transform: pose(17 * wave(phase), 4 * wave(2 * phase + .13), 1.8 * wave(phase + .25))
    }));
    loop("book-stars", 8.4, phase => ({
      transform: `scale(${.65 + .49 * phase})`, opacity: arch(phase) ** 2
    }));
    turnPage(scene, animations);
    scene.querySelectorAll('[data-part="spark"]').forEach((spark, index) => {
      loop(spark, 7.6, phase => {
        const glint = (.5 + .5 * wave(phase - .3 + .24 * index)) ** 7;
        return { opacity: .1 + .9 * glint, transform: `scale(${.35 + .53 * glint})` };
      });
    });
  }
  return animations;
}

function releaseParticle(particle: Element, theme: Theme, fraction: number, index: number) {
  const direction = fraction * 2 - 1;
  const turn = direction * (theme === "book" ? 102 : 22);
  const size = theme === "whale" ? [.6, .27, .43, .31, .7][index % 5] : index % 2 ? .53 : .83;
  const path = frames(24, phase => {
    const distance = 1 - (1 - phase) ** 1.5;
    let across, down, spin;
    if (theme === "whale") {
      const height = 72 - 25 * direction ** 2 - [0, 21, 9, 32][index % 4];
      across = (direction * 123 - 32) * distance + 5 * wave(phase);
      down = -4 * height * phase * (1 - phase) + (14 - 24 * direction) * phase ** 2;
      spin = 38 * phase;
    } else if (theme === "crane") {
      across = (75 + fraction * 134) * distance;
      down = -(90 - 93 * fraction) * distance - 12 * arch(phase) + 15 * wave(phase * 1.5 + fraction) * arch(phase);
      spin = -20 + 32 * phase + turn * arch(phase);
    } else {
      across = 183 * direction * distance + 17 * wave(phase + fraction) * arch(phase);
      down = -(198 - 76 * direction ** 2 - 34 * (index % 3)) * distance + 14 * phase ** 2;
      spin = turn * phase;
    }
    return {
      opacity: Math.min(1, 7 * phase, 3.8 * (1 - phase)),
      transform: `${pose(across, down, spin)} scale(${.12 + size * arch(phase) ** .56})`
    };
  });
  return particle.animate(path, { duration: 1360 + index % 3 * 115, delay: (index * 73) % 310 });
}

function startBurst(scene: HTMLElement, theme: Theme) {
  const particles = scene.querySelectorAll('[data-part="particle"]');
  const animations = Array.from(particles, (particle, i) =>
    releaseParticle(particle, theme, i / (particles.length - 1), i),
  );
  if (theme === "whale") {
    // 只叠加一次发力。基础游动的相位不变，收尾时附加角度和角速度一起归零。
    const strokes = [["flipper", -3.5, 0], ["peduncle", 2, 90], ["tail", 5.5, 200]] as const;
    for (const [part, degrees, delay] of strokes) {
      const segment = scene.querySelector(`[data-part="${part}"]`);
      if (!segment) continue;
      animations.push(segment.animate(frames(32, phase => ({
        transform: `rotate(${degrees * wave(phase) * arch(phase) ** 2}deg)`
      })), { duration: 1420, delay, composite: "add" }));
    }
  }
  const glow = scene.querySelector('[data-part="glow"]');
  if (glow) {
    animations.push(glow.animate([
      { opacity: .65 }, { opacity: 1, transform: "scale(1.5)", offset: .44 }, { opacity: .65 },
    ], { duration: 900, easing: "cubic-bezier(.22, 1, .36, 1)" }));
  }
  const strength = theme === "whale" ? 7 : 11;
  const response = scene.querySelector('[data-part="response"]');
  if (response) {
    animations.push(response.animate(frames(42, phase => ({
      transform: pose(4 * arch(phase) ** 2, strength * wave(phase + .19) * arch(phase) ** 2,
        (theme === "book" ? .5 : 2.4) * wave(phase + .23) * arch(phase) ** 2)
    })), { duration: 1620 }));
  }
  return animations;
}

// 只管理本实例创建的动画。隐藏时保留进度，卸载和关闭动效时取消，避免干扰显影的 CSS 动画。
export function createGenerationMotion(scene: HTMLElement, theme: Theme, index: number, total: number) {
  const loops = startLoops(scene, theme, index, total);
  const arrival = scene.querySelector('[data-part="art"]')?.animate([
    { opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" },
  ], { duration: 420, easing: `cubic-bezier(${MOTION_EASE.out.join(",")})` });
  let burst: Animation[] | null = null;

  function stopBurst() {
    burst?.forEach(animation => animation.cancel());
    burst = null;
  }

  return {
    activate() {
      if (burst) return;
      const current = startBurst(scene, theme);
      burst = current;
      void Promise.allSettled(current.map(animation => animation.finished)).then(() => {
        if (burst === current) stopBurst();
      });
    },
    sync(active: boolean, waiting: boolean) {
      if (!waiting) {
        stopBurst();
        arrival?.cancel();
      }
      for (const animation of [...loops, ...(burst ?? []), arrival]) {
        if (!animation) continue;
        if (!active || !waiting) {
          if (animation.playState === "running") animation.pause();
        } else if (animation.playState === "paused") animation.play();
      }
    },
    dispose() {
      stopBurst();
      arrival?.cancel();
      loops.forEach(animation => animation.cancel());
    },
  };
}
