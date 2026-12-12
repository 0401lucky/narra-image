"use client";

import { useId, type ReactNode } from "react";

import { PAGE_SEGMENTS, SEGMENT_WIDTH, type Illustration } from "./workbench-generation-motion";

type LayerProps = {
  id: string;
  onError: () => void;
  children: ReactNode;
};

type WorkbenchGenerationArtProps = {
  illustration: Illustration;
  onError: () => void;
};

// 为每个挂载实例分配独立的渐变、裁切路径和素材引用，避免不同卡片指向同一组 SVG 节点。
export function WorkbenchGenerationArt({ illustration, onError }: WorkbenchGenerationArtProps) {
  const id = useId();
  const Layer = layers[illustration.theme];
  return (
    <svg data-part="art" viewBox="0 0 640 480" fill="none" aria-hidden>
      <defs>
        <radialGradient id={`${id}-halo`}>
          <stop stopColor="#fff" />
          <stop offset=".2" stopColor="#ffedaf" stopOpacity=".97" />
          <stop offset=".54" stopColor="#ffd180" stopOpacity=".55" />
          <stop offset="1" stopColor="#fff1cf" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-silk`} x1="0" x2="1" y1="0" y2="0">
          <stop stopColor="#ffcf96" stopOpacity="0" />
          <stop offset=".22" stopColor="#fffcde" />
          <stop offset=".67" stopColor="#fff" />
          <stop offset="1" stopColor="#ffcf96" stopOpacity="0" />
        </linearGradient>
        <g id={`${id}-starlight`}>
          <circle r="23" fill={`url(#${id}-halo)`} />
          <path d="M0-17Q1-1 13 0 1 1 0 17-1 1-13 0-1-1 0-17" fill="white" />
        </g>
      </defs>
      <Layer id={id} onError={onError}>
        <g transform={`translate(${illustration.origin})`}>
          {Array.from({ length: illustration.count }, (_, i) => (
            <g key={i} data-part="particle" opacity="0">
              <use href={`#${id}-${illustration.shape}`} />
            </g>
          ))}
        </g>
      </Layer>
    </svg>
  );
}

function Whale({ id, onError, children }: LayerProps) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-underbelly`} x1=".3" x2=".65" y1="0" y2="1">
          <stop stopColor="#9488aa" />
          <stop offset=".55" stopColor="#e5bdac" />
          <stop offset="1" stopColor="#f6ba83" />
        </linearGradient>
        <clipPath id={`${id}-whale-trunk`}><path d="M148 307Q198 428 128 506V523H282L381 499L418 523L465 519L507 497L566 467L633 444H768V0H251V317Z" /></clipPath>
        <clipPath id={`${id}-whale-stock`}><path d="M0 294H164V329L172 330Q231 425 155 504H0Z" /></clipPath>
        <clipPath id={`${id}-whale-tail`}><path d="M0 0H262V313L112 319Q94 310 66 323H0Z" /></clipPath>
        <clipPath id={`${id}-whale-fin`}><path d="M196 648V583L257 536L275 517Q310 461 334 453L407 419Q466 370 488 398Q506 434 460 459Q445 478 429 481L414 518 380 588 280 650Z" /></clipPath>
        <clipPath id={`${id}-whale-rear`}><path d="M432 595L486 512Q537 488 572 459L603 515 515 590Z" /></clipPath>
      </defs>
      <g data-part="wake">
        <path stroke={`url(#${id}-silk)`} strokeWidth="1.3" d="M3 237Q142 53 335 185T635 209" />
        <path stroke={`url(#${id}-silk)`} strokeWidth="1.3" d="M0 260Q110 106 284 196T630 234" />
        <path stroke={`url(#${id}-silk)`} d="M12 192Q146 380 426 204T634 169" />
        <g fill="#fffefa">
          <circle cx="98" cy="151" r="2.8" />
          <circle cx="168" cy="276" r="2" />
          <circle cx="475" cy="266" r="3" />
          <circle cx="529" cy="153" r="2.5" />
        </g>
      </g>
      <g data-part="float">
        <path d="M35 154C130 116 169 209 232 198C247 196 258 195 270 192C303 186 325 184 356 168S535 76 610 124" data-part="constellation" />
        <g transform="translate(149 28) scale(.4296875)">
          <defs><image id={`${id}-whale-body`} onError={onError} href="/workbench/whale.webp" width="768" height="768" /></defs>
          <g data-part="far-fin"><use href={`#${id}-whale-body`} clipPath={`url(#${id}-whale-rear)`} /></g>
          <g data-part="peduncle">
            <g data-part="tail"><use href={`#${id}-whale-body`} clipPath={`url(#${id}-whale-tail)`} /></g>
            <use href={`#${id}-whale-body`} clipPath={`url(#${id}-whale-stock)`} />
          </g>
          <use href={`#${id}-whale-body`} clipPath={`url(#${id}-whale-trunk)`} />
          <path fill={`url(#${id}-underbelly)`} d="M272 508Q322 442 413 435L411 523Q366 537 272 508" />
          <g data-part="flipper"><use href={`#${id}-whale-body`} clipPath={`url(#${id}-whale-fin)`} /></g>
        </g>
        <g data-part="spark"><use href={`#${id}-starlight`} x="232" y="198" /></g>
        <g data-part="spark"><use href={`#${id}-starlight`} x="270" y="192" /></g>
        <g data-part="spark"><use href={`#${id}-starlight`} x="356" y="168" /></g>
        <g data-part="trail"><use href={`#${id}-starlight`} transform="scale(.68)" /></g>
        {children}
      </g>
    </>
  );
}

function Crane({ id, onError, children }: LayerProps) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-fold`} x1=".25" x2=".7" y1="0" y2="1">
          <stop stopColor="#c94c1d" />
          <stop offset=".64" stopColor="#f0944d" />
          <stop offset="1" stopColor="#812e31" />
        </linearGradient>
        <clipPath id={`${id}-crane-far`}><path d="M290 428L264 0H700L562 379L537 424L400 344Z" /></clipPath>
        <clipPath id={`${id}-crane-core`}><path d="M0 266H192L299 429L400 341L528 415L560 378L593 380L617 197H768V734H466L429 627L310 587L285 585L162 494L84 467L0 418Z" /></clipPath>
        <clipPath id={`${id}-crane-near`}><path d="M198 437Q241 415 299 437L517 496Q467 510 384 551L249 619L53 754H0V572L165 481Z" /></clipPath>
        <g id={`${id}-little-crane`}>
          <path fill="#cf5432" d="M-20-5L-4-1 7-16 6-1 11-7 19-5 13-5 6 6-2 4Z" />
          <path fill="#ffbd57" d="M-16 13L-4-1 6 3Z" />
          <path fill="#fff2c2" d="M-4-1L7-16 2-1 6 3Z" />
        </g>
      </defs>
      <g data-part="wake">
        <path stroke={`url(#${id}-silk)`} strokeWidth="1.7" d="M5 248Q74 217 186 261T374 158T648 114" />
        <path stroke={`url(#${id}-silk)`} strokeWidth="1" d="M2 225Q85 209 176 245T355 164T642 100" />
        <path stroke={`url(#${id}-silk)`} strokeWidth="1.3" d="M0 258Q155 350 386 217Q501 150 640 210" />
        <path fill="#fffdf5" opacity=".74" d="M87 215l27 7-21 1zM479 146l33-11-24 14zM139 286l23 5-18 1z" />
      </g>
      <g data-part="float">
        <path data-part="constellation" d="M48 235Q170 323 264 257C321 217 342 137 395 118Q466 69 543 90" />
        <g transform="translate(192 65) scale(.338542)">
          <defs><image id={`${id}-crane-body`} onError={onError} href="/workbench/crane.webp" width="768" height="768" /></defs>
          <g data-part="far-wing">
            <use href={`#${id}-crane-body`} clipPath={`url(#${id}-crane-far)`} />
            <g data-part="spark"><use href={`#${id}-starlight`} transform="translate(460 269) scale(2.6)" /></g>
            <g data-part="spark"><use href={`#${id}-starlight`} transform="translate(574 155) scale(2.6)" /></g>
          </g>
          <path fill={`url(#${id}-fold)`} d="M192 456L397 347L561 425 495 570 261 562Z" />
          <use href={`#${id}-crane-body`} clipPath={`url(#${id}-crane-core)`} />
          <g data-part="spark"><use href={`#${id}-starlight`} transform="translate(386 384) scale(2.6)" /></g>
          <g data-part="near-wing">
            <use href={`#${id}-crane-body`} clipPath={`url(#${id}-crane-near)`} />
            <g data-part="spark"><use href={`#${id}-starlight`} transform="translate(217 568) scale(2.6)" /></g>
          </g>
        </g>
        <g data-part="trail"><use href={`#${id}-starlight`} transform="scale(.63)" /></g>
        {children}
      </g>
    </>
  );
}

function Book({ id, onError, children }: LayerProps) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-dawn`} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#fff5c1" />
          <stop offset="1" stopColor="#ffa068" />
        </linearGradient>
        <linearGradient id={`${id}-page`} x1="0" x2="1" y1=".2" y2=".5">
          <stop stopColor="#cb875e" />
          <stop offset=".16" stopColor="#f7d9a8" />
          <stop offset=".63" stopColor="#fff6db" />
          <stop offset="1" stopColor="#ffe1ac" />
        </linearGradient>
        <g id={`${id}-gold-leaf`}>
          <path d="M-10-14Q0-19 10-13L11 13Q0 10-10 15Z" stroke="#dc9044" strokeWidth="1" fill="#fff2be" />
          <path d="M0-10Q1-1 8 0 1 1 0 9-1 1-8 0-1-1 0-10" fill="#e89230" />
        </g>
      </defs>
      <g data-part="float">
        <g data-part="landscape">
          <g data-part="page-sun">
            <circle cx="327" cy="157" r="106" fill={`url(#${id}-halo)`} />
            <circle cx="327" cy="157" r="48" fill={`url(#${id}-dawn)`} stroke="#fff9df" strokeWidth="2" />
            <circle cx="327" cy="157" r="57" stroke="#fff9e8" strokeDasharray="1 5" strokeWidth="3" />
          </g>
          <path fill="#9186b1" d="M191 233L233 207 255 210 286 168 299 183 316 167 327 155 344 175 368 192 387 160 411 200 455 232 361 259 296 256Z" />
          <path fill="#fff2d6" d="M270 190L286 168 299 183 285 177 279 186 280 180ZM301 181L327 155 344 175 332 170 328 180 324 168 314 178 315 171ZM366 195L387 160 403 187 387 174 384 181 382 176Z" />
          <path fill="#676594" d="M177 232L225 183 244 199 256 187 292 220 345 198 377 212 399 201 455 233 358 257 296 259Z" />
          <path fill="#ffc089" d="M186 231Q231 206 277 217T376 218T449 230L350 260 248 249Z" />
          <path fill="#ad6570" d="M188 226Q216 193 273 224L334 248 281 252ZM284 252Q380 200 442 225L362 256Z" />
          <path data-part="distant-birds" d="M235 165q10-2 15 5 5-9 12-11M262 138q8 0 13 6 3-6 10-8M365 118q9 0 13 5 4-7 11-8" stroke="#695071" strokeWidth="2" strokeLinecap="round" />
        </g>
        <image onError={onError} href="/workbench/book.webp" x="157" y="204" width="326" height="116" />
        <defs>
          <g id={`${id}-turning-page`}>
            <path d="M0 247C26 213 75 220 122 224L144 268C102 267 47 247 0 287Z" fill={`url(#${id}-page)`} stroke="#f6c679" />
            <path d="M9 247Q37 219 113 232M11 269Q45 246 131 259" fill="none" stroke="#dfa652" strokeWidth=".8" />
            <path d="M69 231Q70 242 81 243 70 244 69 255 68 244 57 243 68 242 69 231Z" fill="#d4903e" />
          </g>
        </defs>
        <g data-part="leaf" transform="translate(320 0)">
          {Array.from({ length: PAGE_SEGMENTS }, (_, i) => (
            <g key={i}>
              <clipPath id={`${id}-strip-${i}`}>
                <rect x={i * SEGMENT_WIDTH - 1} width={SEGMENT_WIDTH + 2} height="300" />
              </clipPath>
              <use data-part="strip" href={`#${id}-turning-page`} clipPath={`url(#${id}-strip-${i})`} />
            </g>
          ))}
        </g>
        <g data-part="book-stars">
          <use href={`#${id}-starlight`} x="231" y="138" />
          <use href={`#${id}-starlight`} x="443" y="166" />
          <use href={`#${id}-starlight`} x="315" y="70" />
          <path stroke="#fff" strokeWidth="1.4" d="M307 235Q225 203 231 138M335 235Q430 227 443 166" strokeDasharray="1 6" strokeLinecap="round" />
        </g>
        <g data-part="spark"><use href={`#${id}-starlight`} x="255" y="262" /></g>
        <g data-part="spark"><use href={`#${id}-starlight`} x="381" y="262" /></g>
        {children}
      </g>
    </>
  );
}

const layers = { whale: Whale, crane: Crane, book: Book };
