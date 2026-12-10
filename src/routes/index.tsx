import { Routes, Route, Navigate } from 'react-router';
import { lazy, Suspense, useState } from 'react';
import { ROUTES } from './routes';
import { ParcoursPage } from '../features/parcours/ParcoursPage';
import { ParcoursIndexPage } from '../features/parcours/ParcoursIndexPage';
import { WikiPage } from '../features/wiki/WikiPage';
import { AppShell, DiscoverPage, FeaturePlaceholder, HomePage as HomePageComponent } from '../components';
import { useAnalytics } from '../hooks/useAnalytics';

// Lazy-loaded components for code splitting (NFR-1.4)
const LoginForm = lazy(() => import('../components/auth/LoginForm/LoginForm'));
const SignupForm = lazy(() => import('../components/auth/SignupForm/SignupForm'));

// Home page using the new UI components
function HomePage() {
  return (
    <AppShell>
      <HomePageComponent />
    </AppShell>
  );
}

function ConfigurationPage() {
  return (
    <AppShell>
      <FeaturePlaceholder
        featureName="Configuration"
        description="Application settings and preferences."
        migrationPriority="medium"
      />
    </AppShell>
  );
}


function LoginPage() {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  return (
    <AppShell>
      <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}>Loading...</div>}>
        {mode === 'login' ? (
          <LoginForm onSwitchToSignup={() => setMode('signup')} />
        ) : (
          <SignupForm onSwitchToLogin={() => setMode('login')} />
        )}
      </Suspense>
    </AppShell>
  );
}

function ArticlePage() {
  return (
    <AppShell>
      <FeaturePlaceholder
        featureName="Article Viewer"
        description="Historical article and content display."
        migrationPriority="medium"
      />
    </AppShell>
  );
}

export default function AppRoutes() {
  useAnalytics();

  return (
    <Routes>
        <Route path={ROUTES.PARCOURS_INDEX} element={<ParcoursIndexPage />} />
        <Route path={ROUTES.PARCOURS} element={<ParcoursPage />} />
        <Route path={ROUTES.PARCOURS_MODULE} element={<ParcoursPage />} />
        <Route path={ROUTES.PARCOURS_BLOCK} element={<ParcoursPage />} />
        <Route path={ROUTES.WIKI} element={<WikiPage />} />
      <Route path={ROUTES.HOME} element={<HomePage />} />
      <Route path={ROUTES.CONFIGURATION} element={<ConfigurationPage />} />
      <Route path={ROUTES.DISCOVER} element={<AppShell><DiscoverPage /></AppShell>} />
      <Route path={ROUTES.LOGIN} element={<LoginPage />} />
      <Route path={ROUTES.ARTICLE} element={<ArticlePage />} />
      {/* Catch-all redirect to home */}
      <Route path="*" element={<Navigate to={ROUTES.HOME} replace />} />
    </Routes>
  );
}
