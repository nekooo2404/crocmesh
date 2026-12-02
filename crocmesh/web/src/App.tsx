import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { detectBrowserCapabilities } from './capabilities';
import { ReceiverPanel } from './components/ReceiverPanel';
import { SenderPanel } from './components/SenderPanel';
import { MESSAGES, type Locale } from './i18n';
import { consumeInviteFromLocation } from './invitation/invite-link';
import { consumeM2InviteFromLocation, type M2Invite } from './protocol/peer-auth';

type ActiveTab = 'send' | 'receive' | 'status';
const TAB_ORDER: readonly ActiveTab[] = ['send', 'receive', 'status'];

export function App() {
  const [locale, setLocale] = useState<Locale>('vi');
  const [initialM2Invite] = useState<M2Invite | null>(() => {
    try {
      return consumeM2InviteFromLocation();
    } catch {
      return null;
    }
  });
  const [initialInviteCode] = useState<string | null>(() => {
    if (initialM2Invite) return null;
    try {
      return consumeInviteFromLocation()?.code ?? null;
    } catch {
      return null;
    }
  });
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    initialM2Invite || initialInviteCode ? 'receive' : 'send',
  );

  const t = MESSAGES[locale];
  const caps = useMemo(() => detectBrowserCapabilities(), []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const capabilityRows = [
    { key: 'webCrypto', label: t.capWebCrypto, supported: caps.webCrypto },
    { key: 'webRTC', label: t.capWebRTC, supported: caps.webRTC },
    { key: 'fileSystemAccess', label: t.capFileSystemAccess, supported: caps.fileSystemAccess },
    { key: 'opfs', label: t.capOPFS, supported: caps.opfs },
    { key: 'streams', label: t.capStreams, supported: caps.streams },
  ];

  function handleTabKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const idx = TAB_ORDER.indexOf(activeTab);
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = (idx + delta + TAB_ORDER.length) % TAB_ORDER.length;
    setActiveTab(TAB_ORDER[nextIdx]);
  }

  return (
    <main className="shell">
      <header className="header">
        <div>
          <h1>
            {t.title} <span className="badge">{t.milestoneBadge}</span>
          </h1>
          <p>{t.subtitle}</p>
        </div>
        <button
          type="button"
          className="lang-button"
          onClick={() => setLocale((prev) => (prev === 'vi' ? 'en' : 'vi'))}
        >
          {t.langToggleLabel}
        </button>
      </header>

      <nav className="tabs" role="tablist" aria-label="CrocMesh modes" onKeyDown={handleTabKeyDown}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'send'}
          className={`tab ${activeTab === 'send' ? 'active' : ''}`}
          onClick={() => setActiveTab('send')}
        >
          {t.tabSend}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'receive'}
          className={`tab ${activeTab === 'receive' ? 'active' : ''}`}
          onClick={() => setActiveTab('receive')}
        >
          {t.tabReceive}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'status'}
          className={`tab ${activeTab === 'status' ? 'active' : ''}`}
          onClick={() => setActiveTab('status')}
        >
          {t.tabStatus}
        </button>
      </nav>

      {activeTab === 'send' && <SenderPanel messages={t} />}

      {activeTab === 'receive' && (
        <ReceiverPanel
          messages={t}
          capabilities={caps}
          initialFragmentCode={initialInviteCode}
          initialM2Invite={initialM2Invite}
        />
      )}

      {activeTab === 'status' && (
        <section className="grid" aria-label="Overview">
          <article className="card">
            <h2>{t.capabilitiesHeading}</h2>
            <ul className="cap-list">
              {capabilityRows.map((row) => (
                <li key={row.key}>
                  <span>{row.label}</span>
                  <span className={`status ${row.supported ? 'ok' : 'warn'}`}>
                    {row.supported ? t.supported : t.unsupported}
                  </span>
                </li>
              ))}
            </ul>
          </article>

          <article className="card">
            <h2>{t.roadmapHeading}</h2>
            <ol className="roadmap">
              <li>{t.roadmapM0}</li>
              <li>{t.roadmapM1}</li>
              <li>{t.roadmapM2}</li>
              <li>{t.roadmapM3}</li>
              <li>{t.roadmapM4}</li>
            </ol>
          </article>
        </section>
      )}
    </main>
  );
}
