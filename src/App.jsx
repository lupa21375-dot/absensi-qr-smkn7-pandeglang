import React, { Suspense, lazy, useState, useEffect, useRef, useCallback } from 'react';
import gsap from 'gsap';
import SplashScreen from './components/SplashScreen';
import Login from './components/Login';
import Sidebar from './components/Sidebar';
import BottomBar from './components/BottomBar';
import Header from './components/Header';
const Dashboard = lazy(() => import('./components/Dashboard'));
const Scanner = lazy(() => import('./components/Scanner'));
const Siswa = lazy(() => import('./components/Siswa'));
const Riwayat = lazy(() => import('./components/Riwayat'));
const Rekap = lazy(() => import('./components/Rekap'));
const KelolaAkun = lazy(() => import('./components/KelolaAkun'));
const HariLibur = lazy(() => import('./components/HariLibur'));
const CetakQR = lazy(() => import('./components/CetakQR'));
const Database = lazy(() => import('./components/Database'));
const PusatBantuan = lazy(() => import('./components/PusatBantuan'));
const Pengaturan = lazy(() => import('./components/Pengaturan'));
const PortalOrtu = lazy(() => import('./components/PortalOrtu'));
import ToastContainer from './components/Toast';
import { LS, EVENT_SESI_TAMAT, syncJadual } from './utils/api';

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [user, setUser] = useState(() => LS.get('absen_user') || null);
  const [session, setSession] = useState(() => LS.get('absen_session') || null);
  const [currentTab, setCurrentTab] = useState('dash');
  const [theme, setTheme] = useState(() => LS.get('absen_theme') || 'light');
  const [toasts, setToasts] = useState([]);

  const viewContainerRef = useRef(null);
  const toastIdRef = useRef(0);

  // Apply theme to document element
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    LS.set('absen_theme', theme);
  }, [theme]);

  // Tab switch transition animation
  useEffect(() => {
    if (viewContainerRef.current) {
      gsap.fromTo(
        viewContainerRef.current,
        { opacity: 0, y: 14 },
        { opacity: 1, y: 0, duration: 0.35, ease: 'power2.out' }
      );
    }
  }, [currentTab]);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback((message, type = 'info') => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      removeToast(id);
    }, 3800);
  }, [removeToast]);

  const handleLoginSuccess = (userData, sessionId) => {
    setUser({ ...userData, sesi: sessionId });
    setSession(sessionId);
    LS.set('absen_user', { ...userData, sesi: sessionId });
    LS.set('absen_session', sessionId);
    setCurrentTab('dash');
  };

  const handleLogout = useCallback((pesan = 'Anda telah keluar dari aplikasi', jenis = 'info') => {
    setUser(null);
    setSession(null);
    LS.remove('absen_user');
    LS.remove('absen_session');
    addToast(pesan, jenis);
  }, [addToast]);

  // Server menolak sesi (tamat tempoh / akaun dinonaktifkan) → log keluar.
  useEffect(() => {
    const onSesiTamat = (e) => {
      if (!LS.get('absen_session')) return;
      handleLogout(e.detail || 'Sesi berakhir, silakan login kembali', 'error');
    };
    window.addEventListener(EVENT_SESI_TAMAT, onSesiTamat);
    return () => window.removeEventListener(EVENT_SESI_TAMAT, onSesiTamat);
  }, [handleLogout]);

  // Jadual gerbang diambil dari server supaya semua peranti petugas memakai jadual yang sama.
  useEffect(() => {
    if (!session || !user || user.role === 'ortu') return undefined;
    let active = true;
    syncJadual().catch((err) => {
      if (active) addToast(err.message || 'Gagal memuat jadwal sekolah dari server', 'error');
    });
    return () => {
      active = false;
    };
  }, [session, user, addToast]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  // Splash Screen Intro 3D
  if (showSplash) {
    return <SplashScreen onFinish={() => setShowSplash(false)} />;
  }

  // If user is not authenticated, render Login view
  if (!user || !session) {
    return (
      <>
        <ToastContainer toasts={toasts} removeToast={removeToast} />
        <Login onLoginSuccess={handleLoginSuccess} addToast={addToast} />
      </>
    );
  }

  // If authenticated as Parent (Wali Murid)
  if (user?.role === 'ortu') {
    return (
      <div className="min-h-screen w-full overflow-y-auto px-4 pt-5 pb-16 bg-surface">
        <ToastContainer toasts={toasts} removeToast={removeToast} />
        <Suspense fallback={<div className="py-16 text-center text-sm font-semibold text-slate-500">Memuat portal wali murid...</div>}>
          <PortalOrtu user={user} onLogout={() => handleLogout()} addToast={addToast} />
        </Suspense>
      </div>
    );
  }

  // Render view by active tab
  const renderTabContent = () => {
    let content;
    switch (currentTab) {
      case 'dash':
        content = <Dashboard user={user} onNavigate={setCurrentTab} addToast={addToast} />;
        break;
      case 'scan':
        content = <Scanner user={user} addToast={addToast} />;
        break;
      case 'siswa':
        content = <Siswa user={user} addToast={addToast} />;
        break;
      case 'riwayat':
        content = <Riwayat user={user} addToast={addToast} />;
        break;
      case 'rekap':
        content = <Rekap user={user} addToast={addToast} />;
        break;
      case 'akun':
        content = <KelolaAkun user={user} addToast={addToast} />;
        break;
      case 'libur':
        content = <HariLibur user={user} addToast={addToast} />;
        break;
      case 'qr':
        content = <CetakQR user={user} addToast={addToast} />;
        break;
      case 'db':
        content = <Database user={user} addToast={addToast} />;
        break;
      case 'bantuan':
        content = <PusatBantuan user={user} />;
        break;
      case 'set':
        content = (
          <Pengaturan
            user={user}
            onLogout={() => handleLogout()}
            onToggleTheme={toggleTheme}
            theme={theme}
            addToast={addToast}
          />
        );
        break;
      default:
        content = <Dashboard user={user} onNavigate={setCurrentTab} addToast={addToast} />;
    }
    return (
      <Suspense fallback={<div className="py-16 text-center text-sm font-semibold text-slate-500">Memuat halaman...</div>}>
        {content}
      </Suspense>
    );
  };

  return (
    <div className="flex h-screen h-[100dvh] w-full overflow-hidden bg-transparent">
      {/* Toast Notification Layer */}
      <ToastContainer toasts={toasts} removeToast={removeToast} />

      {/* Desktop ERP Sidebar */}
      <Sidebar
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        user={user}
        onLogout={() => handleLogout()}
      />

      {/* Main View Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Top Header Bar */}
        <Header
          currentTab={currentTab}
          user={user}
          onToggleTheme={toggleTheme}
          theme={theme}
        />

        {/* Dynamic Content View Container */}
        <main
          ref={viewContainerRef}
          className="flex-1 overflow-x-hidden overflow-y-auto px-4 sm:px-8 pt-2 pb-24 lg:pb-8"
        >
          {renderTabContent()}
        </main>
      </div>

      {/* Mobile Glass Floating Nav */}
      <BottomBar
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        user={user}
        onLogout={() => handleLogout()}
      />
    </div>
  );
}
