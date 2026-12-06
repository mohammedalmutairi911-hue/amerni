import { useEffect, useState } from 'react'
import { Bell, X, Share, PlusSquare } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useApp } from '../contexts/AppContext'
import {
  enablePushNotifications, shouldPromptForPermission, recordPromptDismissed, isPushSupported,
  syncPushSubscription, iosNeedsHomeScreen, PUSH_ASK_EVENT, type PushAskReason,
} from '../lib/push'
import { isNativeApp } from '../lib/platform'
import { useToast } from './Toast'

// يظهر بعد 30 ثانية من التصفح للمستخدمين المسجّلين، أو فوراً في لحظة مناسبة
// (بعد نشر طلب، أو دخول وضع المنفّذ). لا يظهر مرة ثانية إلا بعد 7 أيام إذا رُفض،
// وفي اللحظات المناسبة بعد يوم واحد.
const APPEAR_AFTER_MS = 30_000
const CONTEXT_MIN_DAYS = 1
const IOS_HINT_KEY = 'amerni_ios_push_hint_last'

const COPY: Record<'default' | PushAskReason, string> = {
  default: 'راح يوصلك إشعار فوري على جوالك لما يقبل عامل طلبك أو يوصلك تحديث مهم',
  task_posted: 'طلبك انتشر للمنفّذين ✅ فعّل الإشعارات عشان نعلمك أول ما أحد يقبله',
  worker: 'فعّل الإشعارات عشان يوصلك كل طلب جديد أول بأول — أول من يقبل ياخذه',
}

function iosHintAllowed(minDays: number): boolean {
  const last = localStorage.getItem(IOS_HINT_KEY)
  if (!last) return true
  return (Date.now() - parseInt(last, 10)) / 86_400_000 >= minDays
}

export function PushPrompt() {
  const { user } = useAuth()
  const { page } = useApp()
  const { toast } = useToast()
  const [mode, setMode] = useState<null | 'enable' | 'ios'>(null)
  const [reason, setReason] = useState<'default' | PushAskReason>('default')
  const [enabling, setEnabling] = useState(false)

  // مزامنة صامتة: لو الإذن ممنوح من قبل والجهاز مو محفوظ، نحفظه بدون أي نافذة
  useEffect(() => {
    if (!user || isNativeApp()) return
    void syncPushSubscription()
  }, [user?.id])

  // العرض التلقائي بعد 30 ثانية
  useEffect(() => {
    if (!user || isNativeApp()) return
    if (['landing', 'join'].includes(page)) return
    let want: null | 'enable' | 'ios' = null
    if (isPushSupported() && shouldPromptForPermission()) want = 'enable'
    else if (iosNeedsHomeScreen() && iosHintAllowed(7)) want = 'ios'
    if (!want) return
    const t = setTimeout(() => { setReason('default'); setMode(want) }, APPEAR_AFTER_MS)
    return () => clearTimeout(t)
  }, [user?.id, page])

  // العرض الفوري في لحظة مناسبة
  useEffect(() => {
    if (!user || isNativeApp()) return
    const onAsk = (e: Event) => {
      const r = ((e as CustomEvent).detail?.reason || 'default') as PushAskReason
      if (isPushSupported() && shouldPromptForPermission(CONTEXT_MIN_DAYS)) { setReason(r); setMode('enable') }
      else if (iosNeedsHomeScreen() && iosHintAllowed(CONTEXT_MIN_DAYS)) { setReason(r); setMode('ios') }
    }
    window.addEventListener(PUSH_ASK_EVENT, onAsk)
    return () => window.removeEventListener(PUSH_ASK_EVENT, onAsk)
  }, [user?.id])

  const handleEnable = async () => {
    setEnabling(true)
    const res = await enablePushNotifications()
    setEnabling(false)
    setMode(null)
    if (res.success) {
      toast('✅ راح توصلك الإشعارات على جوالك', 'success')
    } else if (res.reason === 'denied') {
      toast('رفضت الإذن — فعّله لاحقاً من إعدادات الإشعارات', 'info')
    }
  }

  const handleDismiss = () => {
    if (mode === 'ios') localStorage.setItem(IOS_HINT_KEY, Date.now().toString())
    else recordPromptDismissed()
    setMode(null)
  }

  if (!mode) return null

  return (
    <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] lg:bottom-4 left-4 right-4 z-40 max-w-sm mx-auto lg:mx-0 lg:right-auto lg:left-4">
      <div className="bg-white border-2 border-primary-500/20 rounded-2xl p-4 shadow-2xl animate-in slide-in-from-bottom-4">
        <div className="flex items-start gap-3 mb-3">
          <div className="w-10 h-10 rounded-xl bg-primary-100 flex items-center justify-center flex-shrink-0">
            <Bell size={18} className="text-primary-600" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-bold text-slate-900 text-sm mb-0.5">فعّل الإشعارات</p>
            {mode === 'enable' ? (
              <p className="text-xs text-slate-500 leading-relaxed">{COPY[reason]}</p>
            ) : (
              <>
                <p className="text-xs text-slate-500 leading-relaxed mb-2">
                  {reason === 'default'
                    ? 'عشان توصلك الإشعارات على الآيفون، أضف أمرني للشاشة الرئيسية:'
                    : COPY[reason] + '. في الآيفون لازم أول تضيف أمرني للشاشة الرئيسية:'}
                </p>
                <ol className="text-xs text-slate-700 space-y-1.5">
                  <li className="flex items-center gap-1.5">١. اضغط زر المشاركة <Share size={14} className="text-primary-600" /> تحت</li>
                  <li className="flex items-center gap-1.5">٢. اختر «إضافة إلى الشاشة الرئيسية» <PlusSquare size={14} className="text-primary-600" /></li>
                  <li>٣. افتح أمرني من الأيقونة وفعّل الإشعارات</li>
                </ol>
              </>
            )}
          </div>
          <button onClick={handleDismiss} aria-label="إغلاق"
            className="text-slate-400 hover:text-slate-600 flex-shrink-0 w-8 h-8 -m-1 flex items-center justify-center">
            <X size={16} />
          </button>
        </div>
        {mode === 'enable' ? (
          <div className="flex gap-2">
            <button onClick={handleDismiss}
              className="flex-1 border border-slate-200 text-slate-600 font-medium py-2 rounded-xl text-xs hover:bg-slate-50 transition-colors">
              لاحقاً
            </button>
            <button onClick={handleEnable} disabled={enabling}
              className="flex-1 bg-primary-500 text-white font-bold py-2 rounded-xl text-xs hover:bg-primary-600 transition-colors disabled:opacity-50">
              {enabling ? 'جاري التفعيل...' : 'فعّل الإشعارات'}
            </button>
          </div>
        ) : (
          <button onClick={handleDismiss}
            className="w-full bg-primary-500 text-white font-bold py-2 rounded-xl text-xs hover:bg-primary-600 transition-colors">
            تمام
          </button>
        )}
      </div>
    </div>
  )
}
