'use client'

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        padding: 16,
        textAlign: 'center',
        background: '#09090b',
        color: '#f4f4f6',
      }}
    >
      <p dir="rtl" lang="ar">حدث خطأ، يرجى المحاولة لاحقاً</p>
      <p dir="ltr" lang="en">An error occurred, please try again.</p>
      <button type="button" onClick={() => retry()} style={{ textDecoration: 'underline', cursor: 'pointer' }}>
        <span lang="ar">إعادة المحاولة</span> / <span lang="en">Try again</span>
      </button>
    </div>
  )
}
