// Page d'accueil de usemoneymaker.com, en verre liquide (kit Liquid Glass de Bilal Gürşen, MIT,
// copié tel quel dans src/components/liquid-glass). Rendue dans #home de dashboard/public/index.html,
// AVANT app.js : le formulaire de connexion (#loginForm, HTML de index.html, auquel app.js se branche)
// est ensuite posé sur la carte de verre de la section « Connecte-toi ».
// Textes : écrits en français ici, traduits par window.mmT (dictionnaires de dashboard/tools/i18n-*.json).
import { StrictMode, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'

import { GlassActionButton } from './components/liquid-glass/glass-action-button'
import { GlassButton } from './components/liquid-glass/glass-button'
import { GlassCard } from './components/liquid-glass/glass-card'
import { GlassTabs } from './components/liquid-glass/glass-tabs'
import './styles.css'

declare global {
  interface Window { mmT?: (s: string) => string; MM_LANG?: string }
}
const t = (s: string) => window.mmT?.(s) ?? s

const MCP = 'https://usemoneymaker.com/mcp'
const AGENTS = {
  claude: {
    label: 'Claude Code',
    cmd: `claude mcp add --transport http moneymaker ${MCP}`,
    then: "Puis tape /mcp dans Claude Code pour te connecter.",
  },
  codex: {
    label: 'Codex',
    cmd: `codex mcp add moneymaker --url ${MCP}`,
    then: "La page de connexion s'ouvre toute seule dans ton navigateur.",
  },
} as const
type Agent = keyof typeof AGENTS

function copyFallback(text: string) {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
  document.body.append(area)
  area.select()
  const ok = document.execCommand('copy')
  area.remove()
  if (!ok) throw new Error('copy')
}

/** Copie, avec un court délai pour que la goutte ait le temps de fondre dans le bouton. */
async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text) } catch { copyFallback(text) }
  await new Promise((r) => setTimeout(r, 350))
}

const Arrow = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
)

function Install() {
  const [agent, setAgent] = useState<Agent>('claude')
  const [reset, setReset] = useState(0)
  const a = AGENTS[agent]
  return (
    <GlassCard className="mx-auto w-full max-w-[860px] p-2.5 text-left sm:p-3" tint={0.5}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-2 pt-1.5 pb-3">
        <GlassTabs
          aria-label={t('Ton agent IA')}
          value={agent}
          onValueChange={(v) => { setAgent(v); setReset((n) => n + 1) }}
          options={(Object.keys(AGENTS) as Agent[]).map((k) => ({ value: k, label: AGENTS[k].label }))}
        />
        <span className="text-[12px] tracking-wide text-white/40">{t('Une commande, dans ton terminal')}</span>
      </div>
      <div className="flex flex-col gap-2 rounded-[20px] bg-black/55 p-3 ring-1 ring-white/10 sm:flex-row sm:items-center sm:py-2 sm:pr-2 sm:pl-4">
        <code className="min-w-0 flex-1 px-1 py-1 font-mono text-[12.5px] leading-6 break-all text-white/90 sm:px-0 sm:py-2 sm:text-[14px]">
          <span className="text-money select-none">$ </span>
          {a.cmd}
        </code>
        <div className="flex shrink-0 justify-end">
        <GlassActionButton
          size="md"
          material="tinted"
          className="bg-white text-black"
          resetKey={reset}
          resetAfter={2200}
          successLabel={t('Copié')}
          onAction={() => copyText(a.cmd)}
        >
          {t('Copier')}
        </GlassActionButton>
        </div>
      </div>
      <p className="px-3 pt-3 pb-1.5 text-[13px] text-white/55">{t(a.then)}</p>
    </GlassCard>
  )
}

function Chat() {
  return (
    <div className="relative mx-auto mt-24 w-full max-w-[720px] px-5">
      <div aria-hidden className="mm-aurora absolute inset-x-[-10%] -inset-y-24 -z-10 opacity-90" />
      <div className="flex justify-end">
        <GlassCard className="max-w-[80%] rounded-[22px] px-5 py-3 text-[16px]" tint={0.35}>
          {t("Combien j'ai gagné cette semaine ?")}
        </GlassCard>
      </div>
      <GlassCard className="mt-4 p-6 sm:p-7" tint={0.55}>
        <p className="font-mono text-[11px] tracking-[0.18em] text-white/45 uppercase">MoneyMaker · get_overview</p>
        <p className="mt-3 text-[56px] leading-none font-semibold tracking-[-0.04em] tabular-nums">2 480 €</p>
        <p className="text-money mt-2 text-[15px] font-medium">{t('+18 % vs semaine dernière')}</p>
        <p className="mt-4 text-[16px] leading-relaxed text-white/70">{t("Surtout l'abonnement annuel aux États-Unis. Tu veux le détail par pays ?")}</p>
      </GlassCard>
      <p className="mt-3 text-center text-[12px] text-white/35">{t('Exemple de réponse')}</p>
    </div>
  )
}

const FEATURES: [string, string][] = [
  ['Achats et abonnements', 'App Store, Google Play et Stripe validés et réunis : accès premium, offres de paywall, webhooks et migration depuis RevenueCat.'],
  ['SDK pour tes apps', 'iOS, Android, Flutter et React Native, plus une API REST documentée.'],
  ['App iPhone et widgets', "Tes ventes en direct sur l'écran d'accueil, avec une notification à chaque vente."],
  ['Classements App Store', 'Rangs, notes et avis de tes apps et de tes concurrents dans 177 pays, avec des alertes.'],
  ['Agents IA via MCP', "Claude et les autres clients MCP lisent tes chiffres et, si tu l'autorises, règlent ton projet."],
  ['Gratuit pendant le lancement', 'Business illimités, sans commission sur tes ventes.'],
]

function Features() {
  return (
    <section className="relative mx-auto mt-36 w-full max-w-[1080px] px-5">
      <div aria-hidden className="mm-aurora absolute inset-0 -z-10 scale-x-125 opacity-60" />
      <h2 className="mm-title text-center text-[clamp(34px,5vw,52px)] font-semibold [word-break:auto-phrase]">{t('Ce que fait MoneyMaker')}</h2>
      <p className="mx-auto mt-4 max-w-[560px] text-center text-[17px] leading-relaxed text-white/55">
        {t("Une alternative hébergée à RevenueCat. Rien à installer ni à héberger, et c'est gratuit pendant le lancement.")}
      </p>
      <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map(([title, body]) => (
          <GlassCard key={title} className="p-6" tint={0.62}>
            <h3 className="text-[17px] font-semibold">{t(title)}</h3>
            <p className="mt-2 text-[14.5px] leading-relaxed text-white/60">{t(body)}</p>
          </GlassCard>
        ))}
      </div>
      <div className="mt-8 flex justify-center">
        <GlassButton asChild size="lg" icon={<Arrow />}>
          <a href="https://apps.apple.com/app/id6821596839" target="_blank" rel="noopener">{t("L'app iPhone sur l'App Store")}</a>
        </GlassButton>
      </div>
    </section>
  )
}

function SignIn() {
  const slot = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const form = document.getElementById('loginForm')
    if (form && slot.current && form.parentElement !== slot.current) {
      slot.current.append(form)
      form.hidden = false
    }
  }, [])
  return (
    <section id="signin" className="relative mx-auto mt-36 w-full max-w-[440px] scroll-mt-10 px-5">
      <div aria-hidden className="mm-aurora absolute -inset-x-40 -inset-y-20 -z-10 opacity-70" />
      <h2 className="mm-title text-center text-[clamp(30px,4vw,40px)] font-semibold">{t('Connecte-toi')}</h2>
      <p className="mt-3 text-center text-[15px] text-white/50">{t('Pour brancher tes stores et suivre tes ventes sur le web.')}</p>
      <GlassCard className="mt-8 p-5 sm:p-6" tint={0.6}>
        <div ref={slot} data-tw-off="" />
      </GlassCard>
    </section>
  )
}

function Nav() {
  return (
    <header className="relative z-10 mx-auto flex w-full max-w-[1180px] items-center justify-between px-5 pt-5 sm:px-8">
      <a href="/" aria-label="MoneyMaker"><img src="/logo.png" alt="MoneyMaker" className="h-9 w-auto" /></a>
      <nav className="flex items-center gap-1 text-[14px] text-white/65 sm:gap-2">
        <a href="/guide" className="hidden rounded-full px-3 py-2 hover:text-white sm:block">{t('Guide')}</a>
        <a href="/docs" className="hidden rounded-full px-3 py-2 hover:text-white sm:block">API</a>
        <a href="/mcp-docs" className="hidden rounded-full px-3 py-2 hover:text-white sm:block">MCP</a>
        <GlassButton asChild size="sm" className="ml-1">
          <a href="#signin">{t('Se connecter')}</a>
        </GlassButton>
      </nav>
    </header>
  )
}

function Hero() {
  return (
    <section className="relative px-5 pt-20 pb-6 text-center sm:pt-28">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-24 -z-10 h-[820px]">
        <div className="mm-aurora absolute inset-0" />
        <div className="mm-grid absolute inset-0" />
      </div>
      <p className="mm-rise inline-flex items-center gap-2 rounded-full bg-white/[0.06] px-3.5 py-1.5 text-[13px] text-white/75 ring-1 ring-white/10">
        <i className="bg-money size-1.5 rounded-full shadow-[0_0_10px_#00f19f]" />
        {t('Maintenant dans Claude et Codex')}
      </p>
      <h1 className="mm-title mm-rise mx-auto mt-7 max-w-[900px] text-[clamp(44px,8.4vw,92px)] font-semibold text-balance [word-break:auto-phrase] [animation-delay:.06s]">
        <span className="block">{t("Tes revenus d'apps.")}</span>
        <span className="mm-fade block">{t('Dans ton agent IA.')}</span>
      </h1>
      <p className="mm-rise mx-auto mt-6 max-w-[560px] text-[clamp(16px,2vw,19px)] leading-relaxed text-white/60 [animation-delay:.12s]">
        {t("Une commande, et Claude ou Codex lit tes ventes App Store, Google Play et Stripe en direct.")}
      </p>
      <div className="mm-rise mt-10 [animation-delay:.18s]">
        <Install />
      </div>
      <p className="mm-rise mt-5 text-[13.5px] text-white/45 [animation-delay:.24s]">
        {t('Sur claude.ai ?')}{' '}
        <a className="text-white/80 underline decoration-white/25 underline-offset-4 hover:decoration-money" href="https://claude.ai/directory/moneymaker" target="_blank" rel="noopener">{t('Ajouter à Claude')}</a>
        <span className="px-2 text-white/25">·</span>
        <a className="text-white/80 underline decoration-white/25 underline-offset-4 hover:decoration-money" href="#signin">{t('Créer un compte')}</a>
      </p>
    </section>
  )
}

function Home(): ReactNode {
  return (
    <div className="relative overflow-x-clip pb-28 text-white">
      <Nav />
      <Hero />
      <Chat />
      <Features />
      <SignIn />
    </div>
  )
}

const mount = document.getElementById('home')
if (mount) {
  document.documentElement.dataset.theme = 'dark'
  // Personne de connecté la dernière fois (indice posé par app.js) : la page s'affiche tout de suite, sans attendre Firebase.
  try { if (localStorage.getItem('mmAuth') !== '1') document.getElementById('login')?.classList.remove('hidden') } catch {}
  // Rendu immédiat, avant app.js : app.js trouve le formulaire et la page déjà en place.
  flushSync(() => createRoot(mount).render(<StrictMode><Home /></StrictMode>))
}
