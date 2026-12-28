import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion, useMotionValueEvent, useReducedMotion, useScroll, useTransform } from 'motion/react'
import { Activity, ArrowDown, ArrowRight, BarChart3, Bell, Check, Cpu, Gauge, Radio, ShieldCheck, Workflow, Zap } from 'lucide-react'

const features = [
  { icon: Cpu, title: 'Device monitoring', text: 'See the state of your connected equipment in one focused view.', tone: 'blue' },
  { icon: Activity, title: 'Live telemetry', text: 'Follow incoming sensor readings and spot changes as they happen.', tone: 'cyan' },
  { icon: BarChart3, title: 'Analytics', text: 'Understand patterns in your device data with clear visual context.', tone: 'violet' },
  { icon: Workflow, title: 'Workflow automation', text: 'Turn configurable conditions into the next operational step.', tone: 'purple' },
]
const steps = [
  ['01', 'Connect', 'Register devices and bring their signals into one workspace.', Cpu],
  ['02', 'Monitor', 'Keep device status and recent readings in view.', Activity],
  ['03', 'Analyze', 'Explore telemetry trends and understand what changed.', BarChart3],
  ['04', 'Automate', 'Use workflow rules to respond to conditions.', Workflow],
]
const fadeUp = { initial: { opacity: 0, y: 28 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, amount: 0.18 }, transition: { duration: .7, ease: [.22, 1, .36, 1] } }

export default function Landing() {
  const reduceMotion = useReducedMotion()
  const [intro, setIntro] = useState(true)
  const [activeStep, setActiveStep] = useState(0)
  const [pointer, setPointer] = useState({ x: 0, y: 0 })
  const storyRef = useRef(null)
  const { scrollYProgress } = useScroll({ target: storyRef, offset: ['start start', 'end end'] })
  const coreScale = useTransform(scrollYProgress, [0, 1], [1, .76])
  useMotionValueEvent(scrollYProgress, 'change', value => setActiveStep(Math.min(3, Math.floor(value * 4))))
  useEffect(() => {
    const timer = window.setTimeout(() => setIntro(false), reduceMotion ? 250 : 1450)
    return () => window.clearTimeout(timer)
  }, [reduceMotion])
  const trackPointer = (event) => {
    if (reduceMotion || window.matchMedia('(pointer: coarse)').matches) return
    const box = event.currentTarget.getBoundingClientRect()
    setPointer({ x: (event.clientX - box.left) / box.width - .5, y: (event.clientY - box.top) / box.height - .5 })
  }

  return <main className="nf-landing nf-cinema">
    <AnimatePresence>{intro && <motion.div className="nf-intro" initial={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: .65 } }}><motion.div className="nf-intro-brand" initial={{ opacity: 0, y: 12, letterSpacing: '.4em' }} animate={{ opacity: 1, y: 0, letterSpacing: '.12em' }} transition={{ duration: .7 }}><span className="nf-brand-mark"><Radio size={20} /></span>NEXUSFLOW</motion.div><motion.div className="nf-intro-core" initial={{ scale: .2, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: .25, duration: .8 }} /></motion.div>}</AnimatePresence>
    <div className="nf-ambient" aria-hidden="true" />
    <nav className="nf-nav" aria-label="Main navigation"><a href="#top" className="nf-brand"><span className="nf-brand-mark"><Radio size={19} /></span>NexusFlow</a><div className="nf-nav-links"><a href="#features">Platform</a><a href="#story">The flow</a></div><div className="nf-nav-actions"><Link to="/login" className="nf-login">Sign in</Link><Link to="/register" className="nf-nav-cta">Get started <ArrowRight size={15} /></Link></div></nav>

    <section id="top" className="nf-hero nf-hero-cinema" onPointerMove={trackPointer} onPointerLeave={() => setPointer({ x: 0, y: 0 })}>
      <div className="nf-grid-glow" aria-hidden="true" />
      <div className="nf-hero-copy">
        <motion.div {...fadeUp} className="nf-eyebrow"><span className="nf-live-dot" /> NEXUSFLOW <b>/</b> INTELLIGENCE IN MOTION</motion.div>
        <h1 className="nf-stagger"><motion.span initial={{ opacity: 0, y: 55 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .45, duration: .75 }}>Monitor smarter.</motion.span><motion.span className="nf-gradient-text" initial={{ opacity: 0, y: 55 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .62, duration: .75 }}>Connect everything.</motion.span></h1>
        <motion.p className="nf-hero-description" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: .9, duration: .7 }}>Your connected world, in motion. Bring device monitoring, live telemetry, analytics and workflow automation into one clear view.</motion.p>
        <motion.div className="nf-hero-actions" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.05 }}><Link to="/register" className="nf-primary">Get started <ArrowRight size={17} /></Link><a href="#story" className="nf-secondary"><ArrowDown size={16} /> Explore the platform</a></motion.div>
        <div className="nf-proof"><span className="nf-proof-icon"><ShieldCheck size={15} /></span><span>One workspace for your connected operations</span></div>
      </div>
      <motion.div className="nf-showcase nf-showcase-core" style={reduceMotion ? {} : { scale: coreScale, rotateY: pointer.x * 5, rotateX: pointer.y * -4 }} aria-label="NexusFlow dashboard preview">
        <div className="nf-core-aura" /><div className="nf-ai-core" aria-hidden="true"><div className="nf-core-ring ring-a"/><div className="nf-core-ring ring-b"/><div className="nf-core-ring ring-c"/><div className="nf-core-center"><Radio size={33}/></div>{Array.from({ length: 22 }, (_, i) => <i key={i} className="nf-particle" style={{ '--i': i }} />)}</div>
        <div className="nf-device-float nf-float-left"><span className="nf-float-icon"><Activity size={15}/></span><span><b>Live telemetry</b><small>Stream connected</small></span><i/></div><div className="nf-device-float nf-float-right"><span className="nf-float-icon nf-purple"><Zap size={15}/></span><span><b>Workflow active</b><small>Rule engine online</small></span></div>
        <DashboardPreview />
      </motion.div>
      <a className="nf-scroll" href="#features"><span/> SCROLL TO EXPLORE</a>
    </section>

    <section id="features" className="nf-section nf-features"><motion.div {...fadeUp} className="nf-section-head"><div><div className="nf-eyebrow">A CONNECTED CONTROL PLANE</div><h2>From signal to <span>clear action.</span></h2></div><p>Everything your team needs to understand what’s happening across your devices — and decide what happens next.</p></motion.div><div className="nf-feature-grid">{features.map(({ icon: Icon, title, text, tone }, index) => <motion.article {...fadeUp} transition={{ ...fadeUp.transition, delay: index * .09 }} key={title} className={`nf-feature nf-tone-${tone}`}><div className="nf-feature-top"><span className="nf-feature-icon"><Icon size={19}/></span><span className="nf-feature-index">0{index + 1}</span></div><h3>{title}</h3><p>{text}</p><span className="nf-feature-arrow"><ArrowRight size={16}/></span></motion.article>)}</div></section>

    <section id="story" className="nf-story" ref={storyRef}><div className="nf-story-pin"><div className="nf-story-core"><div className="nf-story-halo"/><div className="nf-story-orbit orbit-one"/><div className="nf-story-orbit orbit-two"/><div className="nf-story-orbit orbit-three"/><div className="nf-story-links"><span/><span/><span/><span/><span/><span/></div><motion.div className="nf-story-orb" style={reduceMotion ? {} : { scale: coreScale }}><div/><i/><i/><i/><i/><i/><i/></motion.div><div className="nf-network-node node-a"><Cpu size={15}/></div><div className="nf-network-node node-b"><Activity size={15}/></div><div className="nf-network-node node-c"><BarChart3 size={15}/></div><div className="nf-network-node node-d"><Workflow size={15}/></div><div className="nf-network-node node-e"><Radio size={15}/></div><div className="nf-network-node node-f"><Zap size={15}/></div><div className="nf-core-panel panel-a"><i/> 24 DEVICES <b>ONLINE</b></div><div className="nf-core-panel panel-b"><span>22.8°</span> AVG TEMP</div></div><div className="nf-story-content"><div className="nf-eyebrow">THE NEXUSFLOW FLOW</div><h2>One signal.<br/><span>Four ways forward.</span></h2><p>Move from connection to confident action with a platform designed around your devices and their data.</p><div className="nf-story-steps">{steps.map(([n, title, text, Icon], i) => <motion.article key={n} className={i === activeStep ? 'is-active' : ''} animate={{ opacity: i === activeStep ? 1 : .48, x: i === activeStep ? 5 : 0 }} transition={{ duration: .35 }}><span className="nf-story-number">{n}</span><span className="nf-story-icon"><Icon size={17}/></span><div><h3>{title}</h3><p>{text}</p></div><Check size={15}/></motion.article>)}</div></div></div></section>

    <section className="nf-platform"><div className="nf-platform-copy"><div className="nf-eyebrow">THE NEXUSFLOW PLATFORM</div><h2>Clarity across<br/>every connection.</h2><p>Move from scattered device data to one operational picture. NexusFlow brings telemetry, device health, analytics, alerts and workflows into a focused workspace.</p><Link to="/register" className="nf-text-link">Explore your workspace <ArrowRight size={16}/></Link></div><div className="nf-platform-visual"><div className="nf-platform-card nf-platform-main"><div className="nf-platform-card-head"><span><Gauge size={15}/> Connected fleet</span><span className="nf-status-pill">● HEALTHY</span></div><div className="nf-fleet-number">24<span>/ 26</span></div><div className="nf-fleet-caption">devices reporting in real time</div><div className="nf-fleet-bars">{[56,83,69,93,74,100,78,89,61,95,72,86,99,76,90,67,82,94].map((height, i) => <i key={i} style={{ height: `${height}%`, animationDelay: `${i * 35}ms` }}/>)}</div><div className="nf-platform-footer"><span><i/> All systems operational</span><span>Updated just now</span></div></div><div className="nf-alert-card"><span><Bell size={14}/></span><div><b>Threshold reached</b><small>North wing · 30 seconds ago</small></div><strong>Review</strong></div><div className="nf-workflow-card"><span><Zap size={14}/></span><div><b>Workflow triggered</b><small>Temperature rule · Action complete</small></div><Check size={15}/></div></div></section>
    <section className="nf-final-cta"><div className="nf-cta-glow"/><div className="nf-eyebrow"><span className="nf-live-dot"/> YOUR DEVICES, IN SYNC</div><h2>Make every connection<br/>count.</h2><p>Bring your IoT operations into focus with NexusFlow.</p><Link to="/register" className="nf-primary">Get started <ArrowRight size={17}/></Link><span className="nf-cta-note">Already have an account? <Link to="/login">Sign in</Link></span></section>
    <footer className="nf-footer"><a href="#top" className="nf-brand"><span className="nf-brand-mark"><Radio size={19}/></span>NexusFlow</a><span>Connected intelligence, made clear.</span><div><a href="#features">Platform</a><Link to="/login">Sign in</Link><span>© 2026 NexusFlow</span></div></footer>
  </main>
}

function DashboardPreview() { return <div className="nf-laptop"><div className="nf-screen"><div className="nf-dashboard"><aside className="nf-dash-side"><div className="nf-dash-logo"><Radio size={12}/></div><span className="on"><Gauge size={12}/></span><span><Cpu size={12}/></span><span><BarChart3 size={12}/></span><span><Zap size={12}/></span></aside><div className="nf-dash-main"><div className="nf-dash-top"><span>Workspace <b>/ Overview</b></span><div><i/> LIVE&nbsp; SYNC</div></div><div className="nf-dash-heading"><div><small>MONDAY, 09:41 AM</small><h3>Device overview</h3></div><span className="nf-date-chip">Last 24 hours⌄</span></div><div className="nf-metrics"><Metric icon={<Cpu size={12}/>} label="DEVICES ONLINE" value="24" tail="of 26 devices" color="blue"/><Metric icon={<Activity size={12}/>} label="AVG. TEMPERATURE" value="22.8°" tail="↓ 1.4° this hour" color="cyan"/><Metric icon={<Bell size={12}/>} label="ACTIVE ALERTS" value="03" tail="1 needs attention" color="amber"/></div><div className="nf-chart-panel"><div className="nf-panel-head"><span><b>Telemetry overview</b><small>Device readings over time</small></span><div>Temperature　 Humidity</div></div><div className="nf-chart"><svg viewBox="0 0 700 150" preserveAspectRatio="none" aria-hidden="true"><path d="M0 105 C42 102 50 79 90 87 S144 119 183 93 S232 72 267 83 S321 53 356 70 S411 94 450 59 S504 66 541 50 S592 83 628 45 S670 52 700 23" fill="none" stroke="#5b9cff" strokeWidth="3"/><path d="M0 125 C53 115 64 130 103 117 S161 129 198 112 S257 126 295 104 S350 118 391 102 S445 119 488 96 S545 103 579 84 S639 100 700 72" fill="none" stroke="#9a7bff" strokeWidth="2" strokeDasharray="5 5"/></svg></div></div></div></div></div><div className="nf-laptop-base"/><div className="nf-laptop-shadow"/></div> }
function Metric({ icon, label, value, tail, color }) { return <div className={`nf-metric nf-metric-${color}`}><div>{icon}<span>{label}</span></div><strong>{value}</strong><small>{tail}</small></div> }
