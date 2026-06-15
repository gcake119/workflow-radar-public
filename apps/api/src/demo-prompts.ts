import type { CaseMode } from '../../../packages/shared/src/types'

export interface DemoPrompt {
  id: string
  title: string
  interviewNotes: string
  defaultMode: CaseMode
}

export const demoPrompts: ReadonlyArray<DemoPrompt> = [
  {
    id: 'demo-01',
    title: '跨部門請假核准流程',
    interviewNotes:
      '員工在公司入口網站提交請假申請，主管需在 24 小時內完成審核，若請假超過三天需人資二次確認，最後更新行事曆並寄發通知。',
    defaultMode: 'training',
  },
  {
    id: 'demo-02',
    title: '採購報帳申請流程',
    interviewNotes:
      '採購人員建立採購需求單，經採購主管與財務主管雙重簽核後，系統產生採購訂單並由採購員追蹤交貨，結案後自動歸檔付款憑證。',
    defaultMode: 'training',
  },
  {
    id: 'demo-03',
    title: '新進同仁入職 onboarding',
    interviewNotes:
      'HR 發出入職邀請，部門主管審核，IT 建立帳號與設備，行政安排工位與門禁，主管安排首日行程，完成報到後更新通勤與培訓紀錄。',
    defaultMode: 'training',
  },
  {
    id: 'demo-04',
    title: '客訴回覆標準流程',
    interviewNotes:
      '客服接到客訴後先建單分流到對應產品窗口，三工作天內提出處理方案，必要時升級主管決策，完成後回覆客戶並關閉案件。',
    defaultMode: 'training',
  },
  {
    id: 'demo-05',
    title: '活動報名與付款確認',
    interviewNotes:
      '參與者填寫線上報名表，系統產生名單並寄出待繳款提醒，確認付款成功後發送報到通知，活動結束匯出簽到名冊與會後回饋。',
    defaultMode: 'training',
  },
  {
    id: 'demo-06',
    title: '設備維修申請流程',
    interviewNotes:
      '使用者提交維修需求，值班人員確認影響範圍與優先順序，技術組派工處理，驗收完成後關閉工單並要求申請人確認。',
    defaultMode: 'training',
  },
  {
    id: 'demo-07',
    title: '旅費報帳審核',
    interviewNotes:
      '員工上傳機票與住宿憑證，主管核對行程與金額，會計審核差額說明與稅額，通過後撥款並同步更新出差紀錄。',
    defaultMode: 'training',
  },
  {
    id: 'demo-08',
    title: '供應商到貨異常處理',
    interviewNotes:
      '倉務發現到貨數量不一致時上傳問題影像，採購人員確認採購單與合約條件，開立異常通知與退貨申請，完成後更新庫存並關閉異常單。',
    defaultMode: 'training',
  },
  {
    id: 'demo-09',
    title: '專案交付里程碑追蹤',
    interviewNotes:
      'PM 建立里程碑與風險清單，團隊每日更新進度，超時任務需觸發例會審查，客戶簽核後進入下一階段並更新合約版本。',
    defaultMode: 'training',
  },
  {
    id: 'demo-10',
    title: 'SLA 客服工單分派',
    interviewNotes:
      '工單進入第一線分類後自動分派給對應專員，若 4 小時未回應自動升級主管，修復完成後發出結案通知並保留回顧紀錄。',
    defaultMode: 'training',
  },
] as const

