import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CalendarDays,
  CheckCircle2,
  Inbox,
  LayoutDashboard,
  Mail,
  Mailbox,
  Menu,
  MoreHorizontal,
  PauseCircle,
  Plus,
  Settings,
  ShieldCheck,
  X,
  type LucideIcon,
} from 'lucide-react'
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth'
import { addDoc, collection, doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore'
import { auth, db, firebaseConfigured } from './firebase'
import './App.css'

type Section = 'dashboard' | 'mailboxes' | 'plan' | 'contacts' | 'log' | 'tasks'
type Health = 'Healthy' | 'Monitor' | 'Warning' | 'Critical' | 'Paused'

interface BaseRecord { id: string }
interface MailboxRecord extends BaseRecord {
  email: string
  domain: string
  dailyCap: number
  activationDate: string
  authStatus: 'Not verified' | 'Passing' | 'Intermittent' | 'Failed'
  postmasterReputation: string
  health: Health
  sendingStatus: 'Sending' | 'Paused' | 'Stopped'
  lastHealthCheck: string
}
interface PlanRecord extends BaseRecord {
  date: string
  dayNumber: number
  perMailboxCap: number
  newEmails: number
  followUps: number
  actualSent: number
  notes: string
  capChangeApproved: boolean
  capChangeReason: string
}
interface ContactRecord extends BaseRecord {
  email: string
  name: string
  campaign: string
  mailbox: string
  initialSendDate: string
  followUp1: string
  followUp2: string
  followUp3: string
  replyStatus: 'Not replied' | 'Replied' | 'Positive' | 'Negative'
  bounceStatus: 'None' | 'Soft' | 'Hard'
  unsubscribed: boolean
  suppressed: boolean
}
interface LogRecord extends BaseRecord {
  date: string
  mailbox: string
  eventType: string
  value: string
  previousValue: string
  severity: 'Info' | 'Warning' | 'Critical'
  description: string
  recommendedAction: string
  resolved: boolean
  resolutionDate: string
}
interface TaskRecord extends BaseRecord {
  title: string
  cadence: 'Daily' | 'One-time'
  status: 'Not Started' | 'In Progress' | 'Completed' | 'Blocked'
  priority: 'Low' | 'Medium' | 'High'
  completionDate: string
}

const navItems: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
  { id: 'mailboxes', label: 'Mailboxes', icon: Mailbox },
  { id: 'plan', label: 'Daily Plan', icon: CalendarDays },
  { id: 'contacts', label: 'Contacts', icon: Inbox },
  { id: 'log', label: 'Deliverability', icon: Activity },
  { id: 'tasks', label: 'Tasks', icon: CheckCircle2 },
]

function subscribeCollection<T>(name: string, setData: (data: T[]) => void) {
  if (!db) return () => undefined
  return onSnapshot(collection(db, name), (snapshot) => {
    setData(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as T))
  })
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows.map((row) =>
    row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(','),
  ).join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [section, setSection] = useState<Section>('dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [mailboxes, setMailboxes] = useState<MailboxRecord[]>([])
  const [plans, setPlans] = useState<PlanRecord[]>([])
  const [contacts, setContacts] = useState<ContactRecord[]>([])
  const [logs, setLogs] = useState<LogRecord[]>([])
  const [tasks, setTasks] = useState<TaskRecord[]>([])

  useEffect(() => {
    if (!auth) return setAuthLoading(false)
    return onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser)
      setAuthLoading(false)
    })
  }, [])

  useEffect(() => {
    if (!user) return
    const stops = [
      subscribeCollection<MailboxRecord>('mailboxes', setMailboxes),
      subscribeCollection<PlanRecord>('dailyPlans', setPlans),
      subscribeCollection<ContactRecord>('contacts', setContacts),
      subscribeCollection<LogRecord>('deliverabilityLogs', setLogs),
      subscribeCollection<TaskRecord>('tasks', setTasks),
    ]
    return () => stops.forEach((stop) => stop())
  }, [user])

  const today = new Date().toISOString().slice(0, 10)
  const todayPlan = plans.find((plan) => plan.date === today)
  const plannedToday = todayPlan ? todayPlan.newEmails + todayPlan.followUps : 0
  const sentToday = todayPlan?.actualSent ?? 0
  const remaining = mailboxes.reduce((sum, mailbox) =>
    sum + Math.max(mailbox.dailyCap - sentToday, 0), 0)
  const positiveReplies = contacts.filter((contact) => contact.replyStatus === 'Positive').length
  const totalReplies = contacts.filter((contact) => contact.replyStatus !== 'Not replied').length
  const hardBounces = contacts.filter((contact) => contact.bounceStatus === 'Hard').length
  const softBounces = contacts.filter((contact) => contact.bounceStatus === 'Soft').length
  const unsubscribes = contacts.filter((contact) => contact.unsubscribed).length
  const spamComplaints = logs.filter((log) => log.eventType.toLowerCase().includes('spam')).length
  const completedTasks = tasks.filter((task) => task.status === 'Completed').length
  const taskCompletion = tasks.length ? Math.round((completedTasks / tasks.length) * 100) : 0

  const overallStatus = useMemo<'HEALTHY' | 'MONITOR' | 'WARNING' | 'PAUSED'>(() => {
    const hardBounceRate = contacts.length ? hardBounces / contacts.length * 100 : 0
    const spamComplaintRate = sentToday ? spamComplaints / sentToday * 100 : 0
    if (
      mailboxes.some((mailbox) => mailbox.health === 'Critical'
        || mailbox.health === 'Paused'
        || mailbox.authStatus === 'Failed'
        || mailbox.authStatus === 'Intermittent')
      || hardBounceRate > 2
      || spamComplaintRate > 0.3
    ) return 'PAUSED'
    if (hardBounceRate >= 1 || spamComplaintRate >= 0.1) return 'WARNING'
    if (mailboxes.some((mailbox) => mailbox.health === 'Warning') || logs.some((log) => log.severity === 'Critical')) return 'WARNING'
    if (mailboxes.some((mailbox) => mailbox.health === 'Monitor') || logs.some((log) => log.severity === 'Warning')) return 'MONITOR'
    return 'HEALTHY'
  }, [mailboxes, logs])

  async function addRecord(name: string, data: Record<string, unknown>) {
    if (!db) return
    await addDoc(collection(db, name), { ...data, createdAt: serverTimestamp() })
  }

  async function updateRecord(name: string, id: string, patch: Record<string, unknown>) {
    if (!db) return
    await updateDoc(doc(db, name, id), patch)
  }

  function addMailbox() {
    void addRecord('mailboxes', {
      email: '', domain: '', dailyCap: 5, activationDate: '',
      authStatus: 'Not verified', postmasterReputation: 'Not yet recorded',
      health: 'Monitor', sendingStatus: 'Paused', lastHealthCheck: '',
    })
  }

  function addPlan() {
    void addRecord('dailyPlans', {
      date: today,
      dayNumber: (plans.at(-1)?.dayNumber ?? 0) + 1,
      perMailboxCap: 5,
      newEmails: 0,
      followUps: 0,
      actualSent: 0,
      notes: '',
      capChangeApproved: false,
      capChangeReason: '',
    })
  }

  function addContact() {
    void addRecord('contacts', {
      email: '', name: '', campaign: '', mailbox: '', initialSendDate: '',
      followUp1: '', followUp2: '', followUp3: '',
      replyStatus: 'Not replied', bounceStatus: 'None',
      unsubscribed: false, suppressed: false,
    })
  }

  function addTask() {
    void addRecord('tasks', {
      title: 'New setup task', cadence: 'One-time',
      status: 'Not Started', priority: 'Medium', completionDate: '',
    })
  }

  function importCsv(file: File) {
    const reader = new FileReader()
    reader.onload = async () => {
      const [headerLine, ...lines] = String(reader.result).split(/\r?\n/).filter(Boolean)
      if (!headerLine) return
      const headers = headerLine.split(',').map((value) => value.trim().replace(/^"|"$/g, ''))
      for (const line of lines) {
        const values = line.match(/("(?:[^"]|"")*"|[^,]*)/g)?.map((value) =>
          value.replace(/^"|"$/g, '').replaceAll('""', '"').trim(),
        ) ?? []
        const row = Object.fromEntries(headers.map((header, index) => [header, values[index] ?? '']))
        const email = row.email ?? row.Email
        if (!email) continue
        const reply = String(row.replyStatus ?? row.Reply ?? '').toLowerCase()
        const bounce = String(row.bounceStatus ?? row.Bounce ?? '').toLowerCase()
        await addRecord('contacts', {
          email,
          name: row.name ?? row.Name ?? '',
          campaign: row.campaign ?? row.Campaign ?? '',
          mailbox: row.mailbox ?? row.Mailbox ?? '',
          initialSendDate: row.initialSendDate ?? row['Initial Send Date'] ?? '',
          followUp1: '', followUp2: '', followUp3: '',
          replyStatus: reply.includes('positive') ? 'Positive' : reply.includes('replied') ? 'Replied' : 'Not replied',
          bounceStatus: bounce.includes('hard') ? 'Hard' : bounce.includes('soft') ? 'Soft' : 'None',
          unsubscribed: /unsubscribe|unsubscribed/i.test(String(row.unsubscribeStatus ?? row.Unsubscribe ?? '')),
          suppressed: /suppress/i.test(String(row.suppressionStatus ?? row.Suppression ?? '')),
        })
      }
    }
    reader.readAsText(file)
  }

  function exportContacts() {
    downloadCsv('contacts.csv', [
      ['Email', 'Name', 'Campaign', 'Mailbox', 'Initial Send Date', 'Follow-up 1', 'Follow-up 2', 'Follow-up 3', 'Reply Status', 'Bounce Status', 'Unsubscribed', 'Suppressed'],
      ...contacts.map((contact) => [contact.email, contact.name, contact.campaign, contact.mailbox, contact.initialSendDate, contact.followUp1, contact.followUp2, contact.followUp3, contact.replyStatus, contact.bounceStatus, String(contact.unsubscribed), String(contact.suppressed)]),
    ])
  }

  function exportPlan() {
    downloadCsv('daily-plan.csv', [
      ['Date', 'Day', 'Per-mailbox Cap', 'New Emails', 'Follow-ups', 'Actual Sent', 'Notes'],
      ...plans.map((plan) => [plan.date, plan.dayNumber, plan.perMailboxCap, plan.newEmails, plan.followUps, plan.actualSent, plan.notes]),
    ])
  }

  function canScheduleFollowUp(contact: ContactRecord) {
    const mailbox = mailboxes.find((item) => item.email === contact.mailbox)
    return contact.replyStatus === 'Not replied'
      && contact.bounceStatus !== 'Hard'
      && !contact.unsubscribed
      && !contact.suppressed
      && mailbox?.health !== 'Paused'
      && mailbox?.sendingStatus !== 'Paused'
  }

  if (authLoading) return <div className="loading">Loading secure workspace…</div>

  if (!user) {
    return (
      <main className="signin">
        <div className="signin-card">
          <div className="brand-mark"><ShieldCheck size={26} /></div>
          <span className="eyebrow">Cold Email Operations</span>
          <h1>Warmup CRM</h1>
          <p>Sign in with your Google account to access the team workspace.</p>
          {!firebaseConfigured && (
            <div className="config-warning"><AlertTriangle size={18} />Firebase configuration is missing. Add VITE_FIREBASE_* values to enable sign-in.</div>
          )}
          <button className="google-button" disabled={!firebaseConfigured} onClick={() => auth && signInWithPopup(auth, new GoogleAuthProvider())}>
            <span className="google-g">G</span> Continue with Google
          </button>
          <div className="signin-note">No email sending is performed by this app.</div>
        </div>
      </main>
    )
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark"><ShieldCheck size={20} /></div>
          <div><strong>Warmup CRM</strong><span>Operations</span></div>
          <button className="icon-button close-sidebar" onClick={() => setSidebarOpen(false)} aria-label="Close navigation"><X size={18} /></button>
        </div>
        <nav>
          {navItems.map((item) => {
            const Icon = item.icon
            return <button key={item.id} className={section === item.id ? 'active' : ''} onClick={() => { setSection(item.id); setSidebarOpen(false) }}><Icon size={18} />{item.label}</button>
          })}
        </nav>
        <div className="sidebar-bottom">
          <button><Settings size={18} /> Settings</button>
          <div className="user-row">
            {user.photoURL ? <img src={user.photoURL} alt="" /> : <div className="avatar">{user.email?.[0]?.toUpperCase()}</div>}
            <div><strong>{user.displayName || 'Team member'}</strong><span>{user.email}</span></div>
            <button className="icon-button" onClick={() => auth && signOut(auth)} aria-label="Sign out"><X size={16} /></button>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button className="icon-button menu-button" onClick={() => setSidebarOpen(true)} aria-label="Open navigation"><Menu size={20} /></button>
          <div className="breadcrumbs"><span>Workspace</span><span>/</span><strong>{navItems.find((item) => item.id === section)?.label}</strong></div>
          <div className="topbar-actions">
            <label className="import-button"><ArrowUpFromLine size={16} />Import CSV<input type="file" accept=".csv,text/csv" onChange={(event) => event.target.files?.[0] && importCsv(event.target.files[0])} /></label>
            <button className="icon-button" aria-label="More options"><MoreHorizontal size={18} /></button>
          </div>
        </header>

        <div className="content">
          {section === 'dashboard' && (
            <>
              <PageHeading title="Warm-up overview" eyebrow="Daily operations">
                <div className={`status-pill ${overallStatus.toLowerCase()}`}>{overallStatus === 'PAUSED' ? <PauseCircle size={16} /> : <ShieldCheck size={16} />}{overallStatus}</div>
              </PageHeading>
              <div className="metric-grid">
                <Metric label="Warm-up day" value={todayPlan ? String(todayPlan.dayNumber) : 'Not started'} detail={todayPlan ? today : 'No plan for today'} icon={CalendarDays} />
                <Metric label="Sent today" value={`${sentToday} / ${plannedToday}`} detail={`${Math.max(plannedToday - sentToday, 0)} planned remaining`} icon={Mail} />
                <Metric label="Remaining capacity" value={String(remaining)} detail="Across active mailboxes" icon={Mailbox} />
                <Metric label="Task completion" value={`${taskCompletion}%`} detail={`${completedTasks} of ${tasks.length} completed`} icon={CheckCircle2} />
              </div>
              <div className="dashboard-grid">
                <section className="panel">
                  <PanelHeader title="Engagement" subtitle="From recorded contact status" />
                  <div className="engagement-grid">
                    <MetricCompact label="Total replies" value={totalReplies} />
                    <MetricCompact label="Positive replies" value={positiveReplies} />
                    <MetricCompact label="Hard bounces" value={hardBounces} warning={hardBounces > 0} />
                    <MetricCompact label="Soft bounces" value={softBounces} />
                    <MetricCompact label="Spam complaints" value={spamComplaints} warning={spamComplaints > 0} />
                    <MetricCompact label="Unsubscribes" value={unsubscribes} />
                  </div>
                </section>
                <section className="panel">
                  <PanelHeader title="Mailbox capacity" subtitle="Today" />
                  {mailboxes.length === 0
                    ? <EmptyState icon={Mailbox} text="No mailboxes added" action="Add mailbox" onAction={addMailbox} />
                    : <div className="mailbox-list">{mailboxes.map((mailbox) => (
                      <div className="mailbox-row" key={mailbox.id}>
                        <div className={`mailbox-dot ${mailbox.health.toLowerCase()}`} />
                        <div><strong>{mailbox.email || 'Email not recorded'}</strong><span>{mailbox.health} · {mailbox.sendingStatus}</span></div>
                        <strong>{Math.max(mailbox.dailyCap - sentToday, 0)} left</strong>
                      </div>
                    ))}</div>}
                </section>
              </div>
            </>
          )}

          {section === 'mailboxes' && (
            <TableSection title="Mailboxes" subtitle="Sending infrastructure and mailbox health" action="Add mailbox" onAction={addMailbox}>
              {mailboxes.length === 0 ? <EmptyState icon={Mailbox} text="No mailboxes recorded" action="Add mailbox" onAction={addMailbox} /> : (
                <div className="table-wrap"><table><thead><tr><th>Email</th><th>Domain</th><th>Daily cap</th><th>Authentication</th><th>Reputation</th><th>Health</th><th>Sending</th></tr></thead><tbody>
                  {mailboxes.map((mailbox) => <tr key={mailbox.id}>
                    <td><strong>{mailbox.email || 'Not recorded'}</strong></td><td>{mailbox.domain || 'Not recorded'}</td>
                    <td><span className="cap-readonly" title="Cap changes require manual approval outside this read-only view">{mailbox.dailyCap}</span></td>
                    <td><StatusBadge value={mailbox.authStatus} /></td><td>{mailbox.postmasterReputation || 'Not yet recorded'}</td><td><StatusBadge value={mailbox.health} /></td>
                    <td><select className="table-select" value={mailbox.sendingStatus} onChange={(event) => {
                      const sendingStatus = event.target.value as MailboxRecord['sendingStatus']
                      void updateRecord('mailboxes', mailbox.id, { sendingStatus, health: sendingStatus === 'Paused' ? 'Paused' : mailbox.health === 'Paused' ? 'Monitor' : mailbox.health })
                    }}><option>Sending</option><option>Paused</option><option>Stopped</option></select></td>
                  </tr>)}
                </tbody></table></div>
              )}
            </TableSection>
          )}

          {section === 'plan' && (
            <TableSection title="Daily plan" subtitle="Warm-up schedule and approved capacity" action="Add plan" onAction={addPlan} secondaryAction="Export CSV" onSecondary={exportPlan}>
              {plans.length === 0 ? <EmptyState icon={CalendarDays} text="No daily plans recorded" action="Add plan" onAction={addPlan} /> : (
                <div className="table-wrap"><table><thead><tr><th>Date</th><th>Day</th><th>Mailbox cap</th><th>New emails</th><th>Follow-ups</th><th>Actual sent</th><th>Notes</th></tr></thead><tbody>
                  {plans.map((plan) => <tr key={plan.id}><td>{plan.date || 'Not recorded'}</td><td>{plan.dayNumber || 0}</td><td>{plan.perMailboxCap}</td><td>{plan.newEmails}</td><td>{plan.followUps}</td><td>{plan.actualSent}</td><td>{plan.notes || 'No notes'}</td></tr>)}
                </tbody></table></div>
              )}
            </TableSection>
          )}

          {section === 'contacts' && (
            <TableSection title="Contacts" subtitle="Campaign recipients and follow-up eligibility" action="Add contact" onAction={addContact} secondaryAction="Export CSV" onSecondary={exportContacts}>
              {contacts.length === 0 ? <EmptyState icon={Inbox} text="No contacts recorded" action="Add contact" onAction={addContact} /> : (
                <div className="table-wrap"><table><thead><tr><th>Contact</th><th>Campaign</th><th>Mailbox</th><th>Reply</th><th>Bounce</th><th>Suppression</th><th>Follow-up allowed</th></tr></thead><tbody>
                  {contacts.map((contact) => <tr key={contact.id}>
                    <td><strong>{contact.email || 'Not recorded'}</strong><span className="subtext">{contact.name || 'Name not recorded'}</span></td><td>{contact.campaign || 'Not recorded'}</td><td>{contact.mailbox || 'Not assigned'}</td>
                    <td><StatusBadge value={contact.replyStatus} /></td><td><StatusBadge value={contact.bounceStatus} /></td>
                    <td>{contact.unsubscribed ? 'Unsubscribed' : contact.suppressed ? 'Suppressed' : 'Active'}</td><td><StatusBadge value={canScheduleFollowUp(contact) ? 'Eligible' : 'Blocked'} /></td>
                  </tr>)}
                </tbody></table></div>
              )}
            </TableSection>
          )}

          {section === 'log' && (
            <TableSection title="Deliverability log" subtitle="Recorded mailbox events and resolution status" action="Add entry" onAction={() => void addRecord('deliverabilityLogs', { date: today, mailbox: '', eventType: 'Authentication', value: '', previousValue: '', severity: 'Info', description: '', recommendedAction: '', resolved: false, resolutionDate: '' })}>
              {logs.length === 0 ? <EmptyState icon={Activity} text="No deliverability events recorded" action="Add entry" onAction={() => void addRecord('deliverabilityLogs', { date: today, mailbox: '', eventType: 'Authentication', value: '', previousValue: '', severity: 'Info', description: '', recommendedAction: '', resolved: false, resolutionDate: '' })} /> : (
                <div className="table-wrap"><table><thead><tr><th>Date</th><th>Mailbox</th><th>Event</th><th>Value</th><th>Severity</th><th>Status</th></tr></thead><tbody>{logs.map((log) => <tr key={log.id}><td>{log.date}</td><td>{log.mailbox || 'Not recorded'}</td><td>{log.eventType}</td><td>{log.value || 'Not recorded'}</td><td><StatusBadge value={log.severity} /></td><td>{log.resolved ? 'Resolved' : 'Open'}</td></tr>)}</tbody></table></div>
              )}
            </TableSection>
          )}

          {section === 'tasks' && (
            <TableSection title="Tasks" subtitle="Daily and one-time operational setup" action="Add task" onAction={addTask}>
              {tasks.length === 0 ? <EmptyState icon={CheckCircle2} text="No tasks recorded" action="Add task" onAction={addTask} /> : (
                <div className="task-list">{tasks.map((task) => <div className="task-row" key={task.id}>
                  <button className={`task-check ${task.status === 'Completed' ? 'checked' : ''}`} onClick={() => void updateRecord('tasks', task.id, { status: task.status === 'Completed' ? 'Not Started' : 'Completed', completionDate: task.status === 'Completed' ? '' : today })}>{task.status === 'Completed' && <CheckCircle2 size={16} />}</button>
                  <div className="task-name"><strong>{task.title}</strong><span>{task.cadence} · {task.priority} priority</span></div><StatusBadge value={task.status} />
                </div>)}</div>
              )}
            </TableSection>
          )}
        </div>
      </main>
    </div>
  )
}

function Metric({ label, value, detail, icon: Icon }: { label: string; value: string; detail?: string; icon: LucideIcon }) {
  return <article className="metric-card"><div className="metric-icon"><Icon size={18} /></div><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</article>
}
function MetricCompact({ label, value, warning }: { label: string; value: number; warning?: boolean }) {
  return <div className={`metric-compact ${warning ? 'warning' : ''}`}><span>{label}</span><strong>{value}</strong></div>
}
function PanelHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return <div className="panel-header"><div><h2>{title}</h2><p>{subtitle}</p></div><button className="icon-button" aria-label={`Options for ${title}`}><MoreHorizontal size={18} /></button></div>
}
function PageHeading({ title, eyebrow, children }: { title: string; eyebrow: string; children?: ReactNode }) {
  return <div className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1></div>{children}</div>
}
function TableSection({ title, subtitle, action, onAction, secondaryAction, onSecondary, children }: { title: string; subtitle: string; action: string; onAction: () => void; secondaryAction?: string; onSecondary?: () => void; children: ReactNode }) {
  return <>
    <PageHeading title={title} eyebrow="Data">
      <div className="heading-actions">
        {secondaryAction && onSecondary && <button className="secondary-button" onClick={onSecondary}><ArrowDownToLine size={16} />{secondaryAction}</button>}
        <button className="primary-button" onClick={onAction}><Plus size={16} />{action}</button>
      </div>
    </PageHeading>
    <p className="page-subtitle table-subtitle">{subtitle}</p>
    <section className="panel table-panel">{children}</section>
  </>
}
function EmptyState({ icon: Icon, text, action, onAction }: { icon: LucideIcon; text: string; action: string; onAction: () => void }) {
  return <div className="empty-state"><div><Icon size={22} /></div><strong>{text}</strong><button onClick={onAction}><Plus size={15} />{action}</button></div>
}
function StatusBadge({ value }: { value: string }) {
  return <span className={`badge badge-${value.toLowerCase().replaceAll(' ', '-')}`}>{value}</span>
}

export default App
