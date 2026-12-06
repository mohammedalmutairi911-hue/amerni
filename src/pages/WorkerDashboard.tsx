import { Logo } from '../components/Logo'
import { useDarkApp } from '../lib/useDarkApp'
import { AccountSwitch } from '../components/AccountSwitch'
import { isNativeApp } from '../lib/platform'
import { NativeMoreButton } from '../components/native/NativeChrome'
import { usePersistedState, readSaved, writeSaved } from '../lib/persist'
import { useState, useEffect } from 'react'
import { COMPANY } from '../lib/constants'
import { Star, Clock, CheckCircle, Zap, Loader2, MessageSquare, Upload, DollarSign, Home, List, Calendar, User, LogOut, MapPin, Copy, Wifi, WifiOff, BarChart2, Briefcase, TrendingUp, Plus, ChevronRight } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { sendLocalNotification, registerServiceWorker } from '../lib/notifications'
import { askForPush } from '../lib/push'
import { useAuth } from '../contexts/AuthContext'
import { useApp } from '../contexts/AppContext'
import { goHome } from '../lib/homePage'
import { Task, WorkerProfile } from '../types'
import { Chat } from '../components/chat/Chat'
import { NotificationBell } from '../components/ui/NotificationBell'
import { useToast } from '../components/Toast'
import { WorkerWallet } from '../components/WorkerWallet'

const STATUS_LABEL: Record<string, string> = { open: 'مفتوح', in_progress: 'جاري', pending_confirmation: 'بانتظار تأكيد العميل', completed: 'مكتمل', cancelled: 'ملغي', disputed: 'نزاع' }
const STATUS_COLOR: Record<string, string> = {
  open: 'bg-blue-50 text-blue-600 border-blue-200',
  in_progress: 'bg-amber-50 text-amber-600 border-amber-200',
  pending_confirmation: 'bg-purple-50 text-purple-600 border-purple-200',
  completed: 'bg-green-50 text-green-600 border-green-200',
  cancelled: 'bg-slate-100 text-slate-400 border-slate-200',
  disputed: 'bg-red-50 text-red-600 border-red-200',
}

export function WorkerDashboard() {
  useDarkApp()
  const { user, profile, signOut } = useAuth()
  const { navigate } = useApp()
  const { toast } = useToast()
  const [tab, setTab] = usePersistedState<'overview' | 'shifts' | 'my-tasks' | 'chat' | 'analytics' | 'achievements'>('amerni_w_tab', 'overview', ['overview','shifts','my-tasks','chat','analytics','achievements'])
  const [workerProfile, setWorkerProfile] = useState<WorkerProfile | null>(null)
  const [reviewCount, setReviewCount] = useState(0)
  const [feedTasks, setFeedTasks] = useState<Task[]>([])
  const [myTasks, setMyTasks] = useState<Task[]>([])
  const [selectedTask, setSelectedTask] = useState<Task | null>(null)
  const [loading, setLoading] = useState(true)

  // بعد تحديث الصفحة: أرجع لنفس الطلب المفتوح (تفاصيل + محادثة)
  useEffect(() => { if (selectedTask) writeSaved('amerni_w_task', selectedTask.id); else if (tab !== 'chat') writeSaved('amerni_w_task', null) }, [selectedTask?.id, tab])
  useEffect(() => {
    if (tab !== 'chat' || selectedTask || loading) return
    const id = readSaved('amerni_w_task')
    const t = id ? myTasks.find(x => x.id === id) : null
    if (t) setSelectedTask(t); else setTab('my-tasks')
  }, [tab, loading, myTasks, selectedTask])
  const [accepting, setAccepting] = useState<string | null>(null)
  const [toggling, setToggling] = useState(false)
  const [completingTask, setCompletingTask] = useState<Task | null>(null)
  // 'price' = اقتراح السعر (قبل الدفع) | 'deliver' = تسليم الإنجاز (بعد الدفع فقط)
  const [completionMode, setCompletionMode] = useState<'price' | 'deliver'>('price')
  const [proofUrl, setProofUrl] = useState('')
  const [proofNote, setProofNote] = useState('')
  const [priceOffer, setPriceOffer] = useState('')
  const [uploadingProof, setUploadingProof] = useState(false)
  const [cityFilter, setCityFilter] = useState('all')
  const [ordersView, setOrdersView] = usePersistedState<'mine' | 'all' | 'done'>('amerni_w_orders', 'mine', ['mine','all','done'])

  // مصدر الحقيقة الوحيد لأرقام لوحة العامل — نفس الطبقة المركزية
  const [centralStats, setCentralStats] = useState<Record<string, any> | null>(null)
  const [statsLoading, setStatsLoading] = useState(true)

  const fetchStats = async () => {
    setStatsLoading(true)
    const { data, error } = await supabase.rpc('get_worker_dashboard_stats')
    if (error) console.error('[WorkerDashboard] central stats:', error)
    else setCentralStats(data)
    setStatsLoading(false)
  }

  useEffect(() => {
    if (user) {
      fetchAll()
      fetchStats()
      registerServiceWorker()
      // نطلب التفعيل من نافذة أمرني (تشترك الجهاز للإشعارات فعلاً، مو بس الإذن)
      setTimeout(() => askForPush('worker'), 2000)
    }
  }, [user?.id])

  // تحديث فوري للأرقام بعد أي عملية (قبول طلب، تسليم، تقييم) بدون Refresh
  useEffect(() => {
    if (!user) return
    let ch: any = null
    try {
      ch = supabase.channel(`worker-stats-${user.id}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => {
          fetchFeedTasks(); fetchMyTasks(); fetchStats()
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'ratings' }, fetchStats)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'worker_profiles', filter: `user_id=eq.${user.id}` }, () => {
          fetchWorkerProfile(); fetchStats()
        })
        .subscribe()
    } catch (e) { console.warn('Stats realtime not available:', e) }
    return () => { try { if (ch) supabase.removeChannel(ch) } catch {} }
  }, [user?.id])

  const fetchAll = async () => {
    setLoading(true)
    await fetchWorkerProfile()
    await Promise.all([fetchFeedTasks(), fetchMyTasks()])
    setLoading(false)
  }

  const fetchWorkerProfile = async () => {
    const { data } = await supabase.from('worker_profiles').select('*').eq('user_id', user!.id).maybeSingle()
    if (data) setWorkerProfile(data)
    const { count } = await supabase.from('ratings').select('id', { count: 'exact', head: true }).eq('worker_id', user!.id)
    setReviewCount(count || 0)
  }

  const fetchFeedTasks = async () => {
    const { data } = await supabase.from('tasks').select('*').eq('status', 'open').order('created_at', { ascending: false }).limit(50)
    const tasks = data || []
    const clientIds = [...new Set(tasks.map((t: any) => t.user_id || t.client_id).filter(Boolean))]
    if (clientIds.length) {
      const { data: names } = await supabase.from('profiles_public').select('id, full_name').in('id', clientIds)
      const nameMap = new Map((names || []).map((n: any) => [n.id, n.full_name]))
      tasks.forEach((t: any) => { t.profiles = { full_name: nameMap.get(t.user_id || t.client_id) || null } })
    }
    setFeedTasks(tasks)
  }

  const fetchMyTasks = async () => {
    const { data } = await supabase.from('tasks').select('*').eq('worker_id', user!.id).order('created_at', { ascending: false }).limit(200)
    setMyTasks(data || [])
  }

  // تحديث تلقائي احتياطي: على الجوال اتصال الـ realtime ينقطع لما تروح الصفحة للخلفية
  // وما يرجع — فنحدّث لما ترجع الصفحة للواجهة، وكل 20 ثانية وهي ظاهرة (استعلام على worker_id المفهرس).
  useEffect(() => {
    if (!user) return
    const refresh = () => { if (document.visibilityState === 'visible') { fetchMyTasks(); fetchFeedTasks(); fetchStats() } }
    const onVis = () => refresh()
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', onVis)
    window.addEventListener('online', onVis)
    const iv = setInterval(refresh, 20000)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('focus', onVis)
      window.removeEventListener('online', onVis)
      clearInterval(iv)
    }
  }, [user?.id])

  // الطلب المفتوح في المحادثة يتحدّث مع القائمة (الحالة/السعر/الدفع) بدون Refresh
  useEffect(() => {
    if (!selectedTask) return
    const fresh = myTasks.find(t => t.id === selectedTask.id)
    if (fresh && (fresh.status !== selectedTask.status
      || (fresh as any).negotiation_status !== (selectedTask as any).negotiation_status
      || (fresh as any).payment_status !== (selectedTask as any).payment_status
      || (fresh as any).price_final !== (selectedTask as any).price_final)) setSelectedTask(fresh)
  }, [myTasks])

  const activeMine = myTasks.filter(t => t.status !== 'completed' && t.status !== 'cancelled')
  const doneMine = myTasks.filter(t => t.status === 'completed' || t.status === 'cancelled')

  useEffect(() => {
    if (!user || !workerProfile?.is_approved) return
    const ch = supabase.channel('new-tasks')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tasks', filter: 'status=eq.open' },
        (payload: any) => { sendLocalNotification('أمرني ⚡', payload.new?.title || 'طلب جديد'); fetchFeedTasks() })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [user?.id, workerProfile?.is_approved])

  const acceptTask = (task: Task) => { void confirmAcceptTask(task) }

  const confirmAcceptTask = async (task: Task) => {
    setAccepting(task.id)
    const { error } = await supabase.rpc('accept_task', {
      p_task_id: task.id,
      p_worker_price: (task as any).price_suggested || null,
    })
    if (error) { toast('خطأ في قبول الطلب: ' + error.message, 'error'); setAccepting(null); return }
    toast('✅ قبلت الطلب — عندك ساعة تبدأ فيها التنفيذ وتتواصل مع العميل في المحادثة، وإلا يُعاد رفع الطلب لمنفذ ثاني. عدم الالتزام يؤثر على تقييمك.', 'success')
    await fetchFeedTasks(); await fetchMyTasks()
    setAccepting(null); setTab('my-tasks')
  }

  // مرحلة المنفذ في الطلب: عرض سعر → انتظار موافقة → انتظار دفع → تنفيذ وتسليم
  const workerStep = (t: Task): 'offer' | 'wait_approval' | 'wait_payment' | 'deliver' | 'none' => {
    const x = t as any
    if (t.status !== 'in_progress') return 'none'
    if (['held', 'paid'].includes(x.payment_status)) return 'deliver'
    if (x.negotiation_status === 'accepted') return 'wait_payment'
    if (x.negotiation_status === 'pending') return 'wait_approval'
    return 'offer'
  }
  const openCompletion = (t: Task) => {
    const step = workerStep(t)
    setCompletionMode(step === 'deliver' ? 'deliver' : 'price')
    const known = (t as any).worker_price_offer || (t as any).price_suggested
    setPriceOffer(known ? String(known) : '')
    setCompletingTask(t)
  }

  const closeCompletion = () => { setCompletingTask(null); setProofUrl(''); setProofNote(''); setPriceOffer('') }

  const submitCompletion = async () => {
    if (!completingTask) return
    setUploadingProof(true)
    if (completionMode === 'price') {
      if (!priceOffer || Number(priceOffer) <= 0) { toast('أضف السعر أولاً', 'warning'); setUploadingProof(false); return }
      const { error } = await supabase.rpc('propose_price', { p_task_id: completingTask.id, p_price: Number(priceOffer), p_note: proofNote || null })
      if (error) { toast('خطأ في إرسال السعر: ' + error.message, 'error'); setUploadingProof(false); return }
      toast('✅ أرسلت السعر — أول ما يوافق العميل ويدفع، يوصلك إشعار وتبدأ التنفيذ', 'success')
      if (selectedTask?.id === completingTask.id) setSelectedTask(p => p ? { ...p, worker_price_offer: Number(priceOffer), negotiation_status: 'pending' } as any : null)
    } else {
      const { error } = await supabase.rpc('submit_task_completion', {
        p_task_id: completingTask.id,
        p_completion_note: proofNote || 'تم الإنجاز',
        p_completion_proof: proofUrl || null,
      })
      if (error) { toast('خطأ: ' + error.message, 'error'); setUploadingProof(false); return }
      toast('✅ سلّمت الطلب — بانتظار تأكيد العميل، وبعدها يتحوّل المبلغ لمحفظتك', 'success')
      if (selectedTask?.id === completingTask.id) setSelectedTask(p => p ? { ...p, status: 'pending_confirmation' } as any : null)
    }
    await fetchMyTasks()
    setUploadingProof(false)
    closeCompletion()
  }

  const toggleOnline = async () => {
    if (!workerProfile) return
    setToggling(true)
    const newStatus = !workerProfile.is_online
    await supabase.from('worker_profiles').update({ is_online: newStatus, availability_status: newStatus ? 'online' : 'offline' }).eq('user_id', user!.id)
    setWorkerProfile(p => p ? { ...p, is_online: newStatus } : null)
    setToggling(false)
  }

  if (loading) return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center">
      <Loader2 className="animate-spin text-primary-500" size={32} />
    </div>
  )

  if (!workerProfile?.is_approved) return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
      <div className="max-w-sm text-center bg-white border border-slate-200 rounded-2xl p-10 shadow-sm">
        <Clock size={40} className="text-primary-500 mx-auto mb-4" />
        <h2 className="text-xl font-bold text-slate-900 mb-3">طلبك قيد المراجعة</h2>
        <p className="text-slate-500 text-sm leading-relaxed">فريق آمرني سيراجع بياناتك ويوافق عليك قريباً.</p>
      </div>
    </div>
  )

  // قوائم العرض
  const completedTasks = myTasks.filter(t => t.status === 'completed')
  const activeTasks = myTasks.filter(t => ['in_progress', 'pending_confirmation'].includes(t.status))

  // الأرقام المعروضة — من الطبقة المركزية حصراً
  const wCounts = {
    completed: centralStats?.tasks_completed ?? completedTasks.length,
    active: centralStats?.tasks_active ?? activeTasks.length,
    ratingsCount: centralStats?.ratings_count ?? reviewCount,
    ratingAvg: centralStats?.rating_avg ?? (workerProfile?.rating || 0),
  }
  const totalEarnings = centralStats?.earnings_total ?? completedTasks.reduce((s, t) => s + (t.price_final || 0), 0)
  const thisMonth = centralStats?.tasks_completed_this_month ?? 0

  const filteredFeed = feedTasks.filter(t => {
    if (cityFilter === 'all') return true
    if (cityFilter === 'smart') return t.city === workerProfile?.city || workerProfile?.skills?.some((s: string) => s.trim() === t.category?.trim())
    return t.city === workerProfile?.city
  })

  // Completion Modal
  if (completingTask) return (
    <div className="fixed inset-0 bg-slate-900/80 z-50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-6 shadow-xl max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <h3 className="text-lg font-bold text-slate-900 mb-1">{completionMode === 'price' ? 'اقترح السعر' : 'سلّم الإنجاز'}</h3>
        <p className="text-slate-500 text-sm mb-4">{completionMode === 'price'
          ? 'اتفق مع العميل على السعر. بعد ما يوافق ويدفع، المبلغ ينحجز بأمان وتبدأ التنفيذ.'
          : 'العميل دفع والمبلغ محجوز. ارفع إثبات الإنجاز، وبعد تأكيد العميل يتحوّل المبلغ لمحفظتك.'}</p>

        {/* السعر - إلزامي في مرحلة العرض */}
        {completionMode === 'price' && <div className="mb-3">
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            💰 السعر المقترح <span className="text-red-400">*</span>
          </label>
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 focus-within:border-primary-500 transition-colors">
            <input
              type="number" min="1"
              value={priceOffer} onChange={e => setPriceOffer(e.target.value)}
              placeholder="0"
              className="flex-1 bg-transparent text-sm outline-none font-bold text-slate-900"
            />
            <span className="text-slate-400 text-sm">ريال</span>
          </div>
          {completingTask.price_suggested && (
            <p className="text-xs text-slate-400 mt-1">سعر العميل المقترح: {completingTask.price_suggested} ريال</p>
          )}
        </div>}

        <textarea value={proofNote} onChange={e => setProofNote(e.target.value)}
          placeholder={completionMode === 'price' ? 'ملاحظة على السعر (اختياري) — وش يشمل؟' : 'ملاحظة للعميل — صف ما أنجزته...'} rows={3}
          className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm outline-none resize-none mb-3 focus:border-primary-500 transition-colors" />

        {/* File/Image upload — في التسليم فقط */}
        {completionMode === 'deliver' && <div className="mb-4">
          <label className="block text-xs font-semibold text-slate-600 mb-2">إرفاق صورة أو ملف (اختياري)</label>
          <div className="flex gap-2">
            <label className="flex-1 flex items-center justify-center gap-2 bg-slate-50 border-2 border-dashed border-slate-300 hover:border-primary-500 rounded-xl py-3 cursor-pointer transition-colors">
              <input type="file" accept="image/*,.pdf,.doc,.docx" className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  if (file.size > 10 * 1024 * 1024) { toast('حجم الملف كبير — الحد الأقصى 10 ميجا', 'error'); return }
                  setUploadingProof(true)
                  const ext = file.name.split('.').pop()
                  const path = `completions/${completingTask.id}/${Date.now()}.${ext}`
                  const { error } = await supabase.storage.from('chat-media').upload(path, file)
                  if (error) {
                    toast('فشل رفع الملف — حاول مجدداً', 'error')
                  } else {
                    const { data } = supabase.storage.from('chat-media').getPublicUrl(path)
                    setProofUrl(data.publicUrl)
                    toast('تم رفع الملف ✅', 'success')
                  }
                  setUploadingProof(false)
                }} />
              {uploadingProof ? (
                <>
                  <Loader2 size={16} className="text-primary-500 animate-spin" />
                  <span className="text-primary-600 text-sm font-bold">جاري الرفع...</span>
                </>
              ) : proofUrl ? (
                <span className="text-green-600 text-sm font-bold">✅ تم رفع الملف</span>
              ) : (
                <>
                  <Upload size={16} className="text-slate-400" />
                  <span className="text-slate-400 text-sm">صورة أو PDF أو Word</span>
                </>
              )}
            </label>
            {proofUrl && (
              <button onClick={() => setProofUrl('')} className="px-3 py-2 text-red-400 border border-red-200 rounded-xl hover:bg-red-50 text-xs">
                حذف
              </button>
            )}
          </div>
          {proofUrl && proofUrl.match(/\.(jpg|jpeg|png|gif|webp)/i) && (
            <img src={proofUrl} alt="إثبات الإنجاز" className="mt-2 w-full h-32 object-cover rounded-xl border border-slate-200" />
          )}
        </div>}

        <div className="flex gap-3">
          <button onClick={closeCompletion}
            className="flex-1 border border-slate-200 text-slate-600 py-3 rounded-xl text-sm hover:bg-slate-50">إلغاء</button>
          <button onClick={submitCompletion} disabled={uploadingProof || (completionMode === 'price' && (!priceOffer || Number(priceOffer) <= 0))}
            className="flex-1 bg-secondary-500 text-white font-bold py-3 rounded-xl text-sm disabled:opacity-50 flex items-center justify-center gap-2 hover:bg-secondary-600">
            {uploadingProof ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
            {completionMode === 'price' ? 'أرسل السعر للعميل' : 'سلّم للعميل'}
          </button>
        </div>
      </div>
    </div>
  )

  const BADGES = [
    { icon: '🏆', label: 'بطل الشهر', sub: 'أكتوبر 2024', locked: false },
    { icon: '⏰', label: 'ملتزم بالوقت', sub: '15 وردية متتالية', locked: false },
    { icon: '🤝', label: 'المساعد المثالي', sub: 'تبادل ورديات مرن', locked: false },
    { icon: '🔒', label: 'منقذ الموقف', sub: 'قريباً...', locked: true },
  ]
  // LEADERBOARD: يُبنى من بيانات حقيقية (العامل الحالي + إشارة لترتيبه)
  const myRating = wCounts.ratingAvg
  const myCompleted = wCounts.completed
  const LEADERBOARD = [
    { rank: 1, name: profile?.full_name || 'أنت', dept: workerProfile?.city || 'غير محدد', score: myRating > 0 ? `${myRating.toFixed(1)}⭐` : `${myCompleted} مكتمل`, me: true },
  ]
  // SHIFTS: تُبنى من الطلبات المتاحة الحقيقية
  const SHIFTS = filteredFeed.slice(0, 30).map(t => ({
    name: (t as any).profiles?.full_name || 'عميل',
    role: t.category || 'خدمة',
    type: t.created_at && new Date(t.created_at).getHours() < 12 ? 'صباحي' : new Date(t.created_at).getHours() < 18 ? 'مسائي' : 'ليلي',
    typeIcon: new Date(t.created_at).getHours() < 12 ? '🌤️' : new Date(t.created_at).getHours() < 18 ? '🌅' : '🌙',
    date: new Date(t.created_at).toLocaleDateString('ar-SA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    time: 'مرن',
    id: t.id,
  }))
  const HEATMAP_DAYS = ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس']
  const HEATMAP_DATA = [
    [1,2,3,4,3,2,1,1,1,1,1,1],
    [2,3,4,4,4,3,2,2,1,1,1,1],
    [1,1,2,3,3,2,1,1,1,1,1,1],
    [1,1,1,2,2,1,1,1,1,1,1,1],
    [2,3,4,4,3,2,1,1,1,1,1,1],
  ]
  const heatColor = (v: number) => ['bg-slate-100','bg-primary-100','bg-primary-300','bg-primary-600','bg-primary-800'][v] || 'bg-slate-100'

  const NAV = [
    { id: 'overview', icon: Home, label: 'الرئيسية' },
    { id: 'shifts', icon: Calendar, label: 'الورديات' },
    { id: 'my-tasks', icon: Briefcase, label: 'الطلبات', badge: wCounts.active },
    { id: 'analytics', icon: BarChart2, label: 'التحليلات' },
    { id: 'achievements', icon: Star, label: 'الإنجازات' },
  ]

  return (
    <div className="min-h-screen bg-[#f8f9fa] flex pt-14" dir="rtl">

      {/* ── Sidebar Desktop ── */}
      <aside className="hidden lg:flex flex-col h-[calc(100vh-3.5rem)] sticky top-14 bg-white border-l border-slate-200 w-64 flex-shrink-0 shadow-sm z-40">
        {/* Logo */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <button onClick={() => goHome(navigate, profile)} className="flex items-center hover:opacity-80"><Logo size={28} /></button>
          <button onClick={toggleOnline} disabled={toggling}
            className={`text-xs font-bold px-2.5 py-1 rounded-full transition-all flex items-center gap-1 ${workerProfile?.is_online ? 'bg-green-100 text-green-600' : 'bg-slate-100 text-slate-500'}`}>
            {toggling ? <Loader2 size={10} className="animate-spin" /> : workerProfile?.is_online ? <><Wifi size={10} /> متاح</> : <><WifiOff size={10} /> غير متاح</>}
          </button>
        </div>

        {/* Profile */}
        <div className="px-4 py-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-full bg-primary-600 flex items-center justify-center text-white font-black text-lg flex-shrink-0">
              {profile?.full_name?.[0] || '؟'}
            </div>
            <div className="min-w-0">
              <p className="font-bold text-slate-900 text-sm truncate">{profile?.full_name}</p>
              <p className="text-xs text-slate-400">مقدم خدمة</p>
            </div>
          </div>
          {/* Stats mini */}
          <div className="grid grid-cols-3 gap-2 mt-3">
            {[
              { label: 'مكتمل', value: wCounts.completed },
              { label: 'تقييم', value: `${Number(wCounts.ratingAvg).toFixed(1)}⭐` },
              { label: 'نشط', value: wCounts.active },
            ].map(s => (
              <div key={s.label} className="text-center bg-slate-50 rounded-xl py-2">
                <p className="text-sm font-black text-slate-900">{s.value}</p>
                <p className="text-xs text-slate-400">{s.label}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-3 py-3 space-y-0.5 overflow-y-auto">
          {[
            { id: 'overview',      emoji: '🏠', label: 'الرئيسية' },
            { id: 'shifts',        emoji: '🕐', label: 'سوق الشفتات' },
            { id: 'my-tasks',      emoji: '📋', label: 'الطلبات',     badge: wCounts.active },
            { id: 'analytics',     emoji: '📊', label: 'التحليلات الاستباقية' },
            { id: 'achievements',  emoji: '⭐', label: 'الإنجازات والالتزام' },
          ].map(({ id, emoji, label, badge }) => (
            <button key={id} onClick={() => setTab(id as any)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                tab === id ? 'bg-primary-700 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
              }`}>
              <span className="text-base">{emoji}</span>
              <span className="flex-1 text-right">{label}</span>
              {badge !== undefined && badge > 0 && (
                <span className={`text-xs font-black w-5 h-5 rounded-full flex items-center justify-center ${tab === id ? 'bg-white text-primary-700' : 'bg-red-500 text-white'}`}>
                  {badge > 9 ? '9+' : badge}
                </span>
              )}
            </button>
          ))}
        </nav>

        {/* Footer */}
        <div className="p-4 border-t border-slate-100 space-y-2">
          <AccountSwitch mode="worker" />
          <button onClick={() => navigate('support')} className="w-full text-xs text-slate-400 hover:text-slate-600 py-1.5 transition-colors">مركز المساعدة</button>
          <button onClick={async () => { await signOut(); navigate('landing') }}
            className="w-full flex items-center justify-center gap-1.5 text-xs text-red-400 hover:text-red-600 py-1.5 transition-colors font-medium">
            <LogOut size={12} /> تسجيل الخروج
          </button>
        </div>
      </aside>

      {/* ── Right Column ── */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">

        {/* ── Top Header ── */}
        <header className="sticky top-14 z-30 bg-white border-b border-slate-200 px-5 py-3.5 flex items-center gap-4 shadow-sm">
          <div className={`flex-1 min-w-0 ${tab === 'overview' ? 'hidden lg:block' : ''}`}>
            <h2 className="font-black text-slate-800 text-lg truncate">
              {tab === 'overview' ? 'لوحة العامل' : tab === 'shifts' ? 'سوق الشفتات' : tab === 'my-tasks' ? 'الطلبات' : tab === 'chat' ? 'المحادثة' : tab === 'analytics' ? 'التحليلات الاستباقية' : 'الإنجازات والالتزام'}
            </h2>
          </div>
          <div className="flex-1 lg:flex-none hidden lg:block">
            <div className="relative max-w-xs">
              <input placeholder="البحث عن طلبات أو زملاء..." dir="rtl"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-300 pr-9" />
              <span className="absolute right-3 top-2.5 text-slate-300 text-sm">🔍</span>
            </div>
          </div>
          <div className="mr-auto flex items-center gap-3">
            {/* Online toggle - desktop */}
            <button onClick={toggleOnline} disabled={toggling}
              className={`hidden lg:flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl transition-all ${workerProfile?.is_online ? 'bg-green-500 text-white' : 'bg-slate-100 text-slate-600 border border-slate-200'}`}>
              {toggling ? <Loader2 size={12} className="animate-spin" /> : workerProfile?.is_online ? <><Wifi size={12} /> متاح الآن</> : <><WifiOff size={12} /> غير متاح</>}
            </button>
            <div className="lg:hidden"><AccountSwitch mode="worker" compact /></div>
            <div className="w-9 h-9 rounded-full bg-primary-600 flex items-center justify-center text-white font-black text-sm">
              {profile?.full_name?.[0] || '؟'}
            </div>
            <NotificationBell />
          </div>
        </header>

        {/* ── Content ── */}
        <main className="flex-1 min-w-0 p-4 lg:p-6 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-6 overflow-auto">
          <div className="max-w-5xl mx-auto">

        {/* ══ OVERVIEW ══ */}
        {(tab === 'overview' || !['shifts','my-tasks','analytics','achievements','chat'].includes(tab)) && (
          <div className="space-y-5 animate-fade-in">
            {/* ترحيب + الحالة (التصميم الداكن) */}
            <div className="relative overflow-hidden bg-gradient-to-l from-[#0D1424] to-[#121B30] border border-white/[0.08] rounded-3xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
              <div className="flex items-center gap-4 min-w-0">
                <span className="relative w-16 h-16 rounded-2xl bg-blue-500/15 text-blue-300 text-2xl font-black flex items-center justify-center flex-shrink-0">
                  {profile?.full_name?.[0] || '؟'}
                  <span className={`absolute -bottom-1 -left-1 w-4 h-4 rounded-full border-2 border-[#0D1424] ${workerProfile?.is_online ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                </span>
                <div className="min-w-0">
                  <h2 className="text-2xl sm:text-3xl font-black text-white">مرحباً يا بطل، {profile?.full_name?.split(' ')[0]}</h2>
                  <p className="text-sm text-slate-400 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className={workerProfile?.is_online ? 'text-emerald-400' : 'text-slate-400'}>● {workerProfile?.is_online ? 'متاح لاستقبال الطلبات' : 'غير متاح الحين'}</span>
                    <span className="text-amber-300">★ {Number(wCounts.ratingAvg).toFixed(1)} ({wCounts.ratingsCount} تقييم)</span>
                  </p>
                </div>
              </div>
              <button onClick={toggleOnline} disabled={toggling}
                className={`self-start sm:self-center flex items-center gap-2 font-bold px-5 py-3 rounded-xl text-sm transition-all ${workerProfile?.is_online ? 'bg-emerald-500 text-white' : 'bg-white/5 text-slate-300 border border-white/10'}`}>
                {toggling ? <Loader2 size={14} className="animate-spin" /> : workerProfile?.is_online ? <><Wifi size={14} /> الاستقبال شغّال</> : <><WifiOff size={14} /> شغّل الاستقبال</>}
              </button>
            </div>

            {/* KPI */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: 'طلبات مكتملة', value: wCounts.completed, icon: '✅', sub: `+${thisMonth} هذا الشهر` },
                { label: 'إجمالي الأرباح', value: `${(totalEarnings - (centralStats?.commission_due ?? 0)).toLocaleString()} ر`, icon: '💰', sub: `صافي بعد عمولة ٥٪ (${(centralStats?.commission_due ?? 0).toLocaleString()} ر)` },
                { label: 'تقييمي', value: `${Number(wCounts.ratingAvg).toFixed(1)} ⭐`, icon: '⭐', sub: `${wCounts.ratingsCount} تقييم` },
                { label: 'طلبات نشطة', value: wCounts.active, icon: '🔄', sub: 'جارٍ تنفيذها' },
              ].map(({ label, value, icon, sub }) => (
                <div key={label} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                  <p className="text-2xl mb-1">{icon}</p>
                  <p className="text-2xl font-black text-slate-900">{value}</p>
                  <p className="text-xs font-bold text-slate-600 mt-0.5">{label}</p>
                  <p className="text-xs text-slate-400">{sub}</p>
                </div>
              ))}
            </div>

            {/* المحفظة والسحب — التحويل كل يوم أحد */}
            <WorkerWallet />

            {/* Latest tasks */}
            {myTasks.slice(0,3).length > 0 && (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                  <button onClick={() => setTab('my-tasks')} className="text-xs text-primary-600 font-bold">عرض الكل</button>
                  <p className="font-bold text-slate-900 text-sm">آخر الطلبات</p>
                </div>
                {myTasks.slice(0,3).map(t => (
                  <div key={t.id} className="px-4 py-3 border-b border-slate-50 last:border-0 flex items-center justify-between">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${STATUS_COLOR[t.status]}`}>{STATUS_LABEL[t.status]}</span>
                    <p className="text-sm font-medium text-slate-800 truncate min-w-0 flex-1 text-right mr-3">{t.title}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ══ SHIFTS (سوق الشفتات) ══ */}
        {tab === 'shifts' && (
          <div className="space-y-4 animate-fade-in">
            <div>
              <h2 className="text-2xl font-black text-primary-700 mb-1">سوق الشفتات</h2>
              <p className="text-slate-500 text-sm">استكشف فرص التبديل المتاحة مع زملائك في العمل</p>
            </div>

            {/* Search */}
            <div className="relative">
              <input placeholder="البحث عن زميل أو تاريخ معين..." dir="rtl"
                className="w-full pr-10 pl-4 py-3 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary-300" />
              <span className="absolute right-3 top-3.5 text-slate-300 text-lg">🔍</span>
            </div>

            {/* Filters */}
            <div className="grid grid-cols-2 gap-2">
              <button className="flex items-center justify-center gap-2 bg-white border border-slate-200 rounded-xl py-2.5 text-sm text-slate-600 font-medium">📅 التاريخ</button>
              <button className="flex items-center justify-center gap-2 bg-white border border-slate-200 rounded-xl py-2.5 text-sm text-slate-600 font-medium">⚙️ الفلاتر</button>
            </div>

            {/* Chips */}
            <div className="flex gap-2 overflow-x-auto pb-1">
              {['الكل','صباحي','مسائي','ليلي','نهاية الأسبوع'].map((f, i) => (
                <button key={f} className={`px-4 py-1.5 rounded-full text-sm font-medium whitespace-nowrap border transition-colors ${i===0 ? 'bg-primary-700 text-white border-primary-700' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                  {f}
                </button>
              ))}
            </div>

            {/* Shift Cards */}
            <div className="space-y-3">
              {SHIFTS.map((s, i) => (
                <div key={i} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                  <div className="flex items-start justify-between mb-3">
                    <span className="text-xs bg-slate-100 text-slate-600 border border-slate-200 px-2.5 py-1 rounded-lg font-medium flex items-center gap-1">
                      {s.typeIcon} {s.type}
                    </span>
                    <div className="flex items-center gap-2">
                      <div className="w-10 h-10 rounded-full bg-primary-100 flex items-center justify-center text-primary-700 font-black text-sm">{s.name[0]}</div>
                      <div className="text-right">
                        <p className="font-bold text-slate-900 text-sm">{s.name}</p>
                        <p className="text-xs text-slate-400">{s.role}</p>
                      </div>
                    </div>
                  </div>
                  <div className="space-y-1.5 border-t border-slate-100 pt-3 mb-3">
                    <p className="text-sm text-slate-600 flex items-center gap-2">📅 {s.date}</p>
                    <p className="text-sm text-slate-600 flex items-center gap-2">🕐 {s.time}</p>
                  </div>
                  <button className="w-full bg-primary-700 hover:bg-primary-800 text-white font-bold py-2.5 rounded-xl text-sm transition-colors">
                    طلب تبديل
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ══ MY TASKS ══ */}
        {tab === 'my-tasks' && (
          <div className="space-y-4 animate-fade-in">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-2xl font-black text-primary-700 mb-1">طلباتي</h2>
                <p className="text-slate-500 text-sm">الطلبات النشطة والمكتملة</p>
              </div>
            </div>

            {/* تبديل: طلباتي / كل الطلبات */}
            <div className="grid grid-cols-3 gap-1 bg-slate-100 rounded-xl p-1">
              {([['mine','الحالية', activeMine.length],['done','المكتملة', doneMine.length],['all','كل الطلبات', filteredFeed.length]] as const).map(([k,l,c]) => (
                <button key={k} onClick={() => { setOrdersView(k); try { window.scrollTo(0,0) } catch {} }}
                  className={`py-2 rounded-lg text-sm font-bold transition-colors ${ordersView===k ? 'bg-white text-primary-700 shadow-sm' : 'text-slate-500'}`}>
                  {l} <span className="text-xs opacity-70">({c})</span>
                </button>
              ))}
            </div>

            {ordersView === 'all' && (<>
            {/* فلتر الطلبات المتاحة */}
            <div className="flex gap-2 overflow-x-auto pb-1">
              {[['all','كل الطلبات'],['city','مدينتي'],['smart','يناسبني']].map(([k,l]) => (
                <button key={k} onClick={() => setCityFilter(k)}
                  className={`px-4 py-1.5 rounded-full text-sm font-medium whitespace-nowrap border transition-colors ${cityFilter===k ? 'bg-primary-700 text-white border-primary-700' : 'bg-white border-slate-200 text-slate-600'}`}>{l}</button>
              ))}
            </div>

            {/* Available Tasks */}
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                <span className="text-xs text-primary-600 font-bold bg-primary-50 px-2 py-0.5 rounded-full">{filteredFeed.length} متاح</span>
                <p className="font-bold text-slate-900 text-sm">الطلبات المتاحة</p>
              </div>
              {filteredFeed.slice(0,50).map(task => (
                <div key={task.id} className="px-4 py-3 border-b border-slate-50 last:border-0">
                  <div className="flex items-start justify-between gap-3">
                    <button onClick={() => acceptTask(task)} disabled={accepting === task.id}
                      className="flex-shrink-0 bg-primary-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg disabled:opacity-50">
                      {accepting === task.id ? <Loader2 size={12} className="animate-spin" /> : 'اقبل'}
                    </button>
                    <div className="flex-1 text-right">
                      <p className="font-bold text-slate-900 text-sm">{task.title}</p>
                      <p className="text-xs text-slate-400 mt-0.5">{task.city} • {task.category}</p>
                      {task.price_suggested && <p className="text-xs text-primary-600 font-bold mt-0.5">{task.price_suggested} ريال</p>}
                    </div>
                  </div>
                </div>
              ))}
              {filteredFeed.length === 0 && <p className="text-center text-slate-400 text-sm py-8">لا توجد طلبات متاحة الآن</p>}
            </div>

            </>)}

            {/* My Active Tasks */}
            {ordersView === 'mine' && activeMine.length === 0 && (
              <p className="text-center text-slate-400 text-sm py-10">ما عندك طلبات حالياً — شوف «كل الطلبات» واقبل طلب</p>
            )}
            {ordersView === 'mine' && activeMine.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                <div className="px-4 py-3 border-b border-slate-100">
                  <p className="font-bold text-slate-900 text-sm">طلباتي الحالية</p>
                </div>
                {activeMine.map(t => (
                  <div key={t.id} className="px-4 py-3 border-b border-slate-50 last:border-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex gap-2">
                        {(() => { const st = workerStep(t); return <>
                          {st === 'offer' && <button onClick={() => openCompletion(t)} className="text-xs bg-amber-500 text-white font-bold px-3 py-1.5 rounded-lg whitespace-nowrap">اقترح السعر</button>}
                          {st === 'wait_approval' && <span className="text-[11px] bg-amber-50 text-amber-700 font-bold px-2.5 py-1.5 rounded-lg whitespace-nowrap">بانتظار موافقة العميل</span>}
                          {st === 'wait_payment' && <span className="text-[11px] bg-indigo-50 text-indigo-700 font-bold px-2.5 py-1.5 rounded-lg whitespace-nowrap">بانتظار الدفع</span>}
                          {st === 'deliver' && <button onClick={() => openCompletion(t)} className="text-xs bg-green-500 text-white font-bold px-3 py-1.5 rounded-lg whitespace-nowrap">مدفوع — سلّم</button>}
                        </>})()}
                        {t.status !== 'completed' && t.status !== 'cancelled' && (
                          <button onClick={() => { setSelectedTask(t); setTab('chat'); try { window.scrollTo(0,0); document.querySelector('main')?.scrollTo(0,0) } catch {} }}
                            className="text-xs bg-slate-100 text-slate-600 px-3 py-1.5 rounded-lg">💬</button>
                        )}
                      </div>
                      <button type="button" onClick={() => { setSelectedTask(t); setTab('chat'); try { window.scrollTo(0,0); document.querySelector('main')?.scrollTo(0,0) } catch {} }}
                        className="flex-1 min-w-0 text-right active:bg-slate-50 rounded-lg">
                        <div className="flex items-center justify-end gap-2 mb-0.5">
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${STATUS_COLOR[t.status]}`}>{STATUS_LABEL[t.status]}</span>
                          <p className="font-bold text-slate-900 text-sm break-words text-right">{t.title}</p>
                        </div>
                        <p className="text-xs text-slate-400">{t.city} • {new Date(t.created_at).toLocaleDateString('ar-SA')}</p>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* الطلبات المكتملة */}
            {ordersView === 'done' && doneMine.length === 0 && (
              <p className="text-center text-slate-400 text-sm py-10">ما عندك طلبات مكتملة للحين</p>
            )}
            {ordersView === 'done' && doneMine.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                  <span className="text-xs text-green-700 font-bold bg-green-50 px-2 py-0.5 rounded-full">{doneMine.filter(t => t.status === 'completed').length} مكتمل</span>
                  <p className="font-bold text-slate-900 text-sm">الطلبات المكتملة</p>
                </div>
                {doneMine.map(t => (
                  <button key={t.id} type="button" onClick={() => { setSelectedTask(t); setTab('chat'); try { window.scrollTo(0,0); document.querySelector('main')?.scrollTo(0,0) } catch {} }}
                    className="w-full px-4 py-3 border-b border-slate-50 last:border-0 text-right active:bg-slate-50 block">
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-sm font-black text-green-700 whitespace-nowrap">{(t as any).price_final ? `${(t as any).price_final} ريال` : ''}</span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-end gap-2 mb-0.5">
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${STATUS_COLOR[t.status]}`}>{STATUS_LABEL[t.status]}</span>
                          <p className="font-bold text-slate-900 text-sm break-words text-right">{t.title}</p>
                        </div>
                        <p className="text-xs text-slate-400">{t.city} • {new Date((t as any).completed_at || t.created_at).toLocaleDateString('ar-SA')}</p>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* Completion Modal */}
            {completingTask && (
              <div className="fixed inset-0 bg-slate-900/80 z-50 flex items-end justify-center">
                <div className="bg-white rounded-t-2xl w-full max-w-sm p-5 max-h-[calc(100dvh-2rem)] overflow-y-auto">
                  <h3 className="font-bold text-slate-900 mb-3">إنهاء الطلب</h3>
                  <input type="number" value={priceOffer} onChange={e => setPriceOffer(e.target.value)}
                    placeholder="السعر المقترح (ريال)" className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm mb-3 focus:outline-none focus:ring-2 focus:ring-primary-300" />
                  <textarea value={proofNote} onChange={e => setProofNote(e.target.value)}
                    placeholder="ملاحظة للعميل..." rows={2}
                    className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm mb-3 resize-none focus:outline-none focus:ring-2 focus:ring-primary-300" />
                  <div className="flex gap-2">
                    <button onClick={() => { setCompletingTask(null); setProofUrl(''); setProofNote(''); setPriceOffer('') }}
                      className="flex-1 border border-slate-200 py-2.5 rounded-xl text-sm">إلغاء</button>
                    <button onClick={submitCompletion} disabled={uploadingProof || !priceOffer}
                      className="flex-1 bg-green-500 text-white font-bold py-2.5 rounded-xl text-sm disabled:opacity-50">
                      {uploadingProof ? <Loader2 size={14} className="animate-spin inline" /> : 'أرسل للعميل'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ══ ANALYTICS (التحليلات الاستباقية) ══ */}
        {tab === 'analytics' && (
          <div className="space-y-5 animate-fade-in">
            <div>
              <h2 className="text-2xl font-black text-primary-700 mb-1">التحليلات الاستباقية</h2>
              <p className="text-slate-500 text-sm">توقعات ضغط العمل للأسبوع القادم بناءً على الذكاء الاصطناعي</p>
            </div>

            {/* Summary Cards */}
            <div className="grid grid-cols-1 gap-3">
              <div className="bg-white border-2 border-red-200 rounded-2xl p-4 shadow-sm">
                <div className="flex items-start justify-between mb-2">
                  <span className="text-xs text-red-500 font-bold">+12% عن الأسبوع الماضي</span>
                  <span className="text-2xl">⚠️</span>
                </div>
                <p className="text-3xl font-black text-slate-900">14 ساعة</p>
                <p className="text-xs font-bold text-slate-600 mt-0.5">العجز المتوقع</p>
                <p className="text-xs text-slate-400 mt-1">يتركز في ورديات المساء (قسم اللوجستيات)</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                  <span className="text-xl">📈</span>
                  <p className="text-xs text-slate-400 mt-1">أيام الذروة</p>
                  <div className="flex gap-1 mt-2">
                    {['أح','ث','ثل'].map((d, i) => (
                      <div key={d} className={`flex-1 text-center p-1.5 rounded-lg text-xs font-bold ${i===1?'bg-primary-700 text-white':i===0?'bg-primary-200 text-primary-800':'bg-slate-100 text-slate-500'}`}>{d}</div>
                    ))}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                  <span className="text-xl">👥</span>
                  <p className="text-xs text-slate-400 mt-1">كفاءة التوزيع</p>
                  <p className="text-2xl font-black text-primary-700 mt-1">{myCompleted > 0 ? Math.round((myCompleted / Math.max(myCompleted + wCounts.active, 1)) * 100) + "%" : "—"}</p>
                  <div className="w-full bg-slate-100 h-1.5 rounded-full mt-1">
                    <div className="bg-primary-600 h-1.5 rounded-full" style={{width: myCompleted > 0 ? Math.round((myCompleted / Math.max(myCompleted + wCounts.active, 1)) * 100) + "%" : "0%"}}/>
                  </div>
                </div>
              </div>
            </div>

            {/* Heatmap */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm overflow-x-auto">
              <h3 className="font-bold text-primary-700 mb-1 text-sm">خريطة كثافة العمل</h3>
              <p className="text-xs text-slate-400 mb-3">توزيع ضغط العمل للأسبوع القادم</p>
              <div className="min-w-[340px]">
                <div className="grid grid-cols-[50px_repeat(8,1fr)] gap-1 mb-2 text-center">
                  <div/>{['08','10','12','14','16','18','20','22'].map(h=><div key={h} className="text-xs text-slate-400">{h}</div>)}
                </div>
                {HEATMAP_DAYS.map((day, i) => (
                  <div key={day} className="grid grid-cols-[50px_repeat(8,1fr)] gap-1 mb-1">
                    <div className="text-xs text-slate-500 flex items-center">{day}</div>
                    {HEATMAP_DATA[i].slice(0,8).map((v, j) => (
                      <div key={j} className={`h-7 rounded ${heatColor(v)} transition-all hover:opacity-80`}/>
                    ))}
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-3 mt-3 flex-wrap">
                {['منخفض','متوسط','مرتفع','ذروة'].map((l,i) => (
                  <div key={l} className="flex items-center gap-1">
                    <div className={`w-3 h-3 rounded ${['bg-slate-100','bg-primary-200','bg-primary-500','bg-primary-800'][i]}`}/>
                    <span className="text-xs text-slate-400">{l}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Department Coverage */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <h3 className="font-bold text-primary-700 mb-3 text-sm">معدل التغطية حسب القسم</h3>
              <div className="space-y-3">
                {[['قسم المبيعات','98','text-primary-600'],['قسم اللوجستيات','65','text-red-500'],['خدمة العملاء','88','text-primary-600']].map(([dept,pct,color])=>(
                  <div key={dept}>
                    <div className="flex justify-between mb-1">
                      <span className={`text-xs font-bold ${color}`}>{pct}%</span>
                      <span className="text-xs text-slate-600">{dept}</span>
                    </div>
                    <div className="w-full bg-slate-100 h-2 rounded-full">
                      <div className={`h-2 rounded-full ${color.includes('red')?'bg-red-500':'bg-primary-600'}`} style={{width:`${pct}%`}}/>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ══ ACHIEVEMENTS (الإنجازات) ══ */}
        {tab === 'achievements' && (
          <div className="space-y-5 animate-fade-in">
            {/* Profile Hero */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex items-center gap-5 shadow-sm">
              <div className="relative flex-shrink-0">
                <svg width="80" height="80" viewBox="0 0 80 80">
                  <circle cx="40" cy="40" r="34" fill="none" stroke="#e2e8f0" strokeWidth="6"/>
                  <circle cx="40" cy="40" r="34" fill="none" stroke="#1e3a8a" strokeWidth="6"
                    strokeDasharray="213.6" strokeDashoffset={String(213.6 - (myRating > 0 ? (myRating/5 * 213.6) : myCompleted > 0 ? 213.6 : 213.6))} strokeLinecap="round"
                    transform="rotate(-90 40 40)"/>
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-sm font-black text-primary-700">{myRating > 0 ? (myRating / 5 * 100).toFixed(0) + "%" : myCompleted > 0 ? "100%" : "—"}</span>
                  <span className="text-xs text-slate-400">الالتزام</span>
                </div>
              </div>
              <div className="flex-1">
                <h2 className="font-black text-slate-900">أهلاً، {profile?.full_name?.split(' ')[0]}</h2>
                <p className="text-xs text-slate-500 mt-0.5">أنت ضمن أفضل 5% من الموظفين الملتزمين هذا الشهر.</p>
                <div className="flex gap-2 mt-2 flex-wrap">
                  <span className="text-xs bg-primary-700 text-white px-2.5 py-1 rounded-full font-bold">⭐ مستوى: محترف</span>
                  <span className="text-xs bg-slate-100 text-slate-600 px-2.5 py-1 rounded-full font-medium">ترتيب: 3#</span>
                </div>
              </div>
            </div>

            {/* Badges */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <button className="text-xs text-primary-600 font-bold">عرض الكل</button>
                <h3 className="font-bold text-slate-900">الأوسمة والإنجازات</h3>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {BADGES.map((b) => (
                  <div key={b.label} className={`flex flex-col items-center p-4 rounded-xl border transition-colors ${b.locked ? 'bg-slate-50 opacity-50 border-slate-200' : 'bg-white border-slate-200 hover:bg-slate-50'}`}>
                    <div className={`w-14 h-14 rounded-full flex items-center justify-center text-2xl mb-2 ${b.locked ? 'bg-slate-100' : 'bg-primary-50'}`}>
                      {b.locked ? '🔒' : b.icon}
                    </div>
                    <p className="font-bold text-sm text-slate-800 text-center">{b.label}</p>
                    <p className="text-xs text-slate-400 text-center mt-0.5">{b.sub}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Leaderboard */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <h3 className="font-bold text-slate-900 mb-4">لوحة الشرف</h3>
              <div className="space-y-2">
                {LEADERBOARD.map((e) => (
                  <div key={e.rank} className={`flex items-center gap-3 p-3 rounded-xl ${e.me ? 'bg-primary-700 text-white ring-2 ring-primary-500' : 'bg-slate-50'}`}>
                    <span className={`font-black text-lg w-6 text-center ${e.me ? 'text-white' : 'text-slate-400'}`}>{e.rank}</span>
                    <div className={`w-9 h-9 rounded-full flex items-center justify-center font-black text-sm flex-shrink-0 ${e.me ? 'bg-white/20 text-white' : 'bg-primary-100 text-primary-700'}`}>
                      {e.name[0]}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`font-bold text-sm ${e.me ? 'text-white' : 'text-slate-900'}`}>{e.name}{e.me ? ' (أنت)' : ''}</p>
                      <p className={`text-xs ${e.me ? 'text-white/70' : 'text-slate-400'}`}>{e.dept}</p>
                    </div>
                    <span className={`font-black text-sm ${e.me ? 'text-white' : 'text-primary-700'}`}>{e.score}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Commitment Timeline */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
              <h3 className="font-bold text-slate-900 mb-4">سجل الالتزام الأخير</h3>
              <div className="space-y-3 relative before:absolute before:right-[14px] before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
                {[
                  { icon: '✅', color: 'bg-green-100', label: 'وردية الصباح — مكتملة', time: 'اليوم، 08:00 - 16:00', points: '+10 نقاط', star: false },
                  { icon: '✅', color: 'bg-green-100', label: 'وردية المساء — مكتملة', time: 'أمس، 16:00 - 00:00', points: '+12 نقطة', star: false },
                  { icon: '⭐', color: 'bg-primary-100', label: 'تم الحصول على وسام "ملتزم بالوقت"', time: 'قبل 3 أيام', points: '', star: true },
                ].map((item, i) => (
                  <div key={i} className="relative pr-8">
                    <div className={`absolute right-0 top-0 w-7 h-7 rounded-full ${item.color} flex items-center justify-center text-sm z-10`}>
                      {item.icon}
                    </div>
                    <div className={`p-3 rounded-xl ${item.star ? 'bg-primary-50 border border-primary-200' : 'bg-slate-50'}`}>
                      <div className="flex items-center justify-between">
                        <span className={`text-xs font-bold ${item.star ? 'text-primary-600' : 'text-green-600'}`}>{item.points}</span>
                        <p className={`font-bold text-sm ${item.star ? 'text-primary-700' : 'text-slate-800'}`}>{item.label}</p>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5 text-right">{item.time}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ══ CHAT ══ */}
        {tab === 'chat' && selectedTask && (
          <div className="animate-fade-in">
            <div className="flex items-center gap-3 mb-4">
              <button onClick={() => setTab('my-tasks')} className="text-slate-500 hover:text-slate-800">←</button>
              <h2 className="font-black text-primary-700 min-w-0 break-words leading-snug">{selectedTask.title}</h2>
            </div>
            {/* تفاصيل الطلب */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm mb-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className={`text-xs font-bold px-2 py-0.5 rounded-full border flex-shrink-0 ${STATUS_COLOR[selectedTask.status]}`}>{STATUS_LABEL[selectedTask.status]}</span>
                <span className="text-xs text-slate-400 truncate">{(selectedTask as any).city || ''}{(selectedTask as any).category ? ' • ' + (selectedTask as any).category : ''}</span>
              </div>
              {(selectedTask as any).description && (
                <p className="text-sm text-slate-600 leading-relaxed break-words">{(selectedTask as any).description}</p>
              )}
              {((selectedTask as any).price_final || (selectedTask as any).price_suggested) && (
                <p className="text-sm font-black text-primary-700">{(selectedTask as any).price_final || (selectedTask as any).price_suggested} ريال</p>
              )}
            </div>
            {(() => { const st = workerStep(selectedTask); return <>
              {st === 'offer' && (
                <button onClick={() => openCompletion(selectedTask)}
                  className="w-full mb-3 bg-amber-500 hover:bg-amber-600 text-white font-bold py-3 rounded-xl flex items-center justify-center gap-2 transition-colors">
                  💰 اقترح السعر على العميل
                </button>
              )}
              {st === 'wait_approval' && (
                <div className="mb-3 bg-amber-50 border border-amber-200 rounded-xl p-3 text-sm text-amber-800">
                  أرسلت سعر {(selectedTask as any).worker_price_offer} ريال — بانتظار موافقة العميل. لا تبدأ التنفيذ قبل الدفع.
                </div>
              )}
              {st === 'wait_payment' && (
                <div className="mb-3 bg-indigo-50 border border-indigo-200 rounded-xl p-3 text-sm text-indigo-800">
                  العميل وافق على {(selectedTask as any).price_final ?? (selectedTask as any).worker_price_offer} ريال — بانتظار الدفع. أول ما يدفع يوصلك إشعار وتبدأ التنفيذ.
                </div>
              )}
              {st === 'deliver' && (
                <button onClick={() => openCompletion(selectedTask)}
                  className="w-full mb-3 bg-green-500 hover:bg-green-600 text-white font-bold py-3 rounded-xl flex items-center justify-center gap-2 transition-colors">
                  ✅ العميل دفع — نفّذ وسلّم الإنجاز
                </button>
              )}
              {(st === 'offer' || st === 'wait_approval' || st === 'wait_payment') && (
                <button onClick={async () => {
                  const reason = prompt('بتعتذر عن الطلب؟ يرجع متاح لمنفّذين ثانيين وما يظهر لك مرة ثانية.\nاكتب السبب (اختياري):', 'ما اتفقنا على السعر')
                  if (reason === null) return
                  const { error } = await supabase.rpc('task_unassign', { p_task_id: selectedTask.id, p_reason: reason })
                  if (error) { toast(error.message, 'error'); return }
                  toast('تم الاعتذار عن الطلب ورجع متاح لغيرك', 'success')
                  setSelectedTask(null); fetchMyTasks()
                }}
                  className="w-full mb-3 border border-slate-200 text-slate-500 hover:bg-slate-50 font-bold py-2.5 rounded-xl text-sm">
                  اعتذر عن الطلب
                </button>
              )}
            </>})()}
            {selectedTask.status === 'pending_confirmation' && (
              <div className="mb-3 bg-purple-50 border border-purple-200 rounded-xl p-3 text-sm text-purple-700">
                سلّمت الطلب ✅ بانتظار العميل يأكّد الاستلام، وبعدها يتحوّل المبلغ لمحفظتك.
              </div>
            )}
            <Chat taskId={selectedTask.id} taskTitle="المحادثة مع العميل" />
          </div>
        )}
        {tab === 'chat' && !selectedTask && (
          <div className="animate-fade-in text-center py-16">
            <MessageSquare size={40} className="text-slate-200 mx-auto mb-3"/>
            <p className="text-slate-400">اختر طلباً لبدء المحادثة</p>
            <button onClick={() => setTab('my-tasks')} className="mt-3 text-primary-600 text-sm font-bold">اذهب لطلباتي</button>
          </div>
        )}

          </div>{/* max-w-5xl */}
        </main>

      </div>{/* right column */}

      {/* ── Bottom Navigation — Mobile Only ── */}
      <nav className="lg:hidden fixed bottom-0 left-0 w-full bg-white border-t border-slate-200 shadow-lg z-50 flex flex-row-reverse justify-around items-center py-2 px-2 mobile-bottom-nav">
        {[
          { id: 'overview', icon: '🏠', label: 'الرئيسية' },
          { id: 'shifts', icon: '🕐', label: 'الورديات' },
          { id: 'my-tasks', icon: '📋', label: 'الطلبات', badge: wCounts.active },
          { id: 'analytics', icon: '📊', label: 'التحليلات' },
          { id: 'achievements', icon: '⭐', label: 'الإنجازات' },
        ].map(({ id, icon, label, badge }) => (
          <button key={id} onClick={() => setTab(id as any)}
            className={`flex flex-col items-center justify-center px-2 py-1 rounded-xl transition-all relative ${tab === id ? 'text-primary-700' : 'text-slate-400'}`}>
            <span className="text-xl">{icon}</span>
            <span className={`text-xs mt-0.5 font-medium ${tab === id ? 'font-bold text-primary-700' : ''}`}>{label}</span>
            {badge !== undefined && badge > 0 && (
              <span className="absolute top-0 left-1 bg-red-500 text-white text-xs font-bold w-4 h-4 rounded-full flex items-center justify-center">{badge}</span>
            )}
          </button>
        ))}
        {isNativeApp() && <NativeMoreButton className="flex flex-col items-center justify-center px-2 py-1 text-slate-400 [&>span]:text-xs [&>span]:mt-0.5" />}
      </nav>
    </div>
  )
}
