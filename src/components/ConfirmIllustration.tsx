import { useId } from 'react'
import type { ConfirmRequest } from '@/store/session'

type Scene = ConfirmRequest['scene']

const palettes = {
  delete: ['#ff8c66', '#e23c25', '#b62213'],
  field: ['#ff9975', '#eb4930', '#b02818'],
  favorites: ['#ffd76b', '#f2a822', '#cc7210'],
  command: ['#616478', '#30323d', '#14151d'],
  exit: ['#91ceff', '#468be7', '#2d5fbb'],
  export: ['#ffc982', '#ed9024', '#b55a12'],
} as const

const star = 'M29 8q3-6 6 0l6 12 14 2q6 1 2 6L46 39l2 13q1 6-5 3L32 49 20 55q-6 3-5-3l2-13L7 29q-5-6 1-7l14-2Z'

/** 侧栏与窄屏标题共用同一幅插画。渐变 ID 按实例隔离。 */
export function ConfirmIllustration({ scene }: { scene: Scene }) {
  const id = useId()
  const [light, middle, edge] = palettes[scene]
  const paint = `url(#${id}a)`
  const gloss = `url(#${id}b)`
  const glint = `url(#${id}c)`

  return (
    <svg className="s-confirm-illustration emblem" viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={id + 'a'} x2=".38" y2="1">
          <stop stopColor={light} />
          <stop offset=".62" stopColor={middle} />
          <stop offset="1" stopColor={edge} />
        </linearGradient>
        <linearGradient id={id + 'b'} x2="1" y2=".24">
          <stop stopColor="#fff" stopOpacity=".45" />
          <stop offset=".3" stopColor="#fff" stopOpacity=".08" />
          <stop offset=".77" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#530908" stopOpacity=".2" />
        </linearGradient>
        <linearGradient id={id + 'c'} x1=".5" x2=".5" y2="1">
          <stop stopColor="#fff" stopOpacity=".5" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <ellipse cx="32" cy="57" rx="19" ry="3.5" fill={edge} opacity=".12" />
      <ellipse cx="32" cy="57" rx="12" ry="2.3" fill={edge} opacity=".15" />
      {scene === 'delete' && (
        <g transform="rotate(-6 32 32)">
          <path d="M14 21h36l-2.7 29q-.5 6-6 6H22.7q-5.5 0-6-6Z" fill={edge} />
          <path d="M14 20h36l-3 28q-.3 6-6.2 6H23.2Q17.4 54 17 48Z" fill={paint} />
          <path d="M14 20h36l-3 28q-.3 6-6.2 6H23.2Q17.4 54 17 48Z" fill={gloss} />
          <path d="M15 23h34" stroke="#9f2016" strokeOpacity=".26" strokeWidth="5" />
          <path d="m24 31 1 15m7-15v15m8-15-1 15" stroke={edge} strokeWidth="4.5" strokeLinecap="round" opacity=".68" />
          <path d="m24 30 1 15m7-15v15m8-15-1 15" stroke="#ffe0cf" strokeWidth="3" strokeLinecap="round" />
          <g className="lid">
            <path d="M24 16v-3q0-4 4-4h8q4 0 4 4v3" stroke={edge} strokeWidth="4" fill="none" />
            <rect x="10" y="15" width="44" height="10" rx="4" fill={edge} />
            <rect x="10" y="14" width="44" height="9" rx="4" fill={paint} />
            <rect x="10" y="14" width="44" height="6" rx="3" fill={glint} />
            <path d="M15 16h24" stroke="#fff" opacity=".6" strokeWidth="1.5" strokeLinecap="round" />
          </g>
        </g>
      )}
      {scene === 'field' && (
        <>
          <g className="float" transform="rotate(-7 32 32)">
            <rect x="10" y="8" width="40" height="48" rx="9" fill={edge} />
            <rect x="10" y="6" width="40" height="47" rx="9" fill={paint} />
            <rect x="10" y="6" width="40" height="47" rx="9" fill={gloss} />
            <path d="M18 17h19M18 25h25M18 33h12M18 41h9" stroke="#fff6ee" strokeWidth="3" strokeLinecap="round" />
          </g>
          <circle cx="46" cy="45" r="12" fill="#fff3e7" stroke="#c3301f" strokeWidth="2.5" />
          <path d="M41 45h10" stroke="#ce3625" strokeWidth="3" strokeLinecap="round" />
        </>
      )}
      {scene === 'favorites' && (
        <g className="float" transform="rotate(-9 32 32)">
          <path d={star} fill={edge} transform="translate(0 2)" />
          <path d={star} fill={paint} />
          <path d={star} fill={gloss} />
          <path d="M32 11 26 24l-14 2" fill="none" stroke="#ffedb7" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="47" cy="46" r="11" fill="#fff" />
          <path d="M42 46h10" stroke="#df8222" strokeWidth="3" strokeLinecap="round" />
        </g>
      )}
      {scene === 'command' && (
        <>
          <g className="float" transform="rotate(-6 32 32)">
            <rect x="5" y="10" width="53" height="43" rx="9" fill={paint} stroke="#999aa7" />
            <path d="M5 21h53" stroke="#ffffff4d" />
            <circle cx="12" cy="16" r="1.8" fill="#ff8271" />
            <circle cx="18" cy="16" r="1.8" fill="#ffc157" />
            <circle cx="24" cy="16" r="1.8" fill="#7de1bb" />
            <path d="m15 29 6 6-6 6m12 0h7" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          </g>
          <circle cx="48" cy="46" r="12" fill="#ef4a33" stroke="#ffaf95" strokeWidth="1.5" />
          <path d="M48 40v7m0 4v.5" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
        </>
      )}
      {scene === 'exit' && (
        <g className="float">
          <circle cx="32" cy="34" r="24" fill={edge} />
          <circle cx="32" cy="31" r="24" fill={paint} />
          <circle cx="32" cy="31" r="23" fill={gloss} />
          <path d="M32 16v15m-8-10a13 13 0 1 0 16 0" fill="none" stroke="#fff" strokeWidth="4.2" strokeLinecap="round" />
        </g>
      )}
      {scene === 'export' && (
        <g className="float">
          <path d="M32 5 54 13v16q0 20-22 30Q10 49 10 29V13Z" fill={edge} />
          <path d="M32 4 54 12v15q0 20-22 29Q10 47 10 27V12Z" fill={paint} />
          <path d="M32 4 54 12v15q0 20-22 29Q10 47 10 27V12Z" fill={gloss} />
          <rect x="22" y="26" width="20" height="15" rx="4" fill="#fff" />
          <path d="M26 27v-5a6 6 0 0 1 12 0v5" fill="none" stroke="#fff" strokeWidth="3" />
          <path d="M32 32v3" stroke={edge} strokeWidth="3" strokeLinecap="round" />
        </g>
      )}
      <path className="spark" fill={light} d="M54 3q0 6 6 6-6 0-6 6 0-6-6-6 6 0 6-6M6 36q0 4 4 4-4 0-4 4 0-4-4-4 4 0 4-4" />
    </svg>
  )
}
