import type React from 'react';
import { lazy, Suspense, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { MainContent } from './MainContent';
import { TrailButton } from '../navigation/TrailButton';
import { BottomDock } from '../navigation/BottomDock';
import { BottomMenu } from './BottomMenu/BottomMenu';
import { ToolsPanel } from '../navigation/ToolsPanel/ToolsPanel';
import { RightDrawer } from './RightDrawer/RightDrawer';
import { CollectionsContent } from '../library/CollectionsContent';
import { DiscoverPage } from '../library/DiscoverPage';
import { DownloadManager } from '../library/DownloadManager';
import { LayersContent } from '../navigation/LayersContent';
import { SettingsContent } from '../navigation/SettingsContent';
import { LoadingBar } from '../global/LoadingBar';
import { LoginDialog } from '../auth/LoginDialog/LoginDialog';
import { InfoDialog } from '../global/InfoDialog/InfoDialog';
import { useUIStore } from '../../stores/uiStore';
import { useNavigationStore } from '../../stores/navigationStore';
import { useTimelineStore } from '../../stores/timelineStore';
import { useMapStore } from '../../stores/mapStore';
import { clearURLParams } from '../../utils/urlStateUtils';
import { PlaceReader } from '../../features/placeTimeline/PlaceReader';
import { readTargetFromUrl, usePlaceReaderStore } from '../../features/placeTimeline/placeReaderStore';
import { openEntityReader, openProvinceReader } from '../../features/placeTimeline/openReaders';
import styles from './AppShell.module.css';

const Timeline = lazy(() => import('../timeline/Timeline/Timeline').then((m) => ({ default: m.Timeline })));

/** Mode intégré : la carte seule, pour l'encart du cours. */
function useEmbedMode(): boolean {
  return typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('embed') === '1';
}

export interface AppShellProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * AppShell component - Main layout wrapper combining all layout areas.
 * Requirements: 2.1, 2.4, 2.7, 2.8, 2.9
 */

/**
 * Rouvre la cible décrite par l'URL (`reader=province|entity`) une seule fois
 * au montage. Le lecteur reste ensuite piloté par son store.
 */
const DeepLinkReader: React.FC = () => {
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const fromUrl = readTargetFromUrl();
    if (!fromUrl) return;
    if (fromUrl.kind === 'province') {
      void openProvinceReader(fromUrl.name);
    } else {
      void openEntityReader({
        dimension: fromUrl.dimension,
        name: fromUrl.name,
        ...(fromUrl.id ? { id: fromUrl.id } : {}),
      });
    }
  }, []);

  // Retour matériel : on referme le lecteur au lieu de quitter l'application.
  useEffect(() => {
    const onPop = (): void => { usePlaceReaderStore.getState().syncFromUrl(); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  return null;
};

export const AppShell: React.FC<AppShellProps> = ({ children, className }) => {
  const { t } = useTranslation();
  const { rightDrawerOpen, rightDrawerContent, closeRightDrawer, loginDialogOpen, closeLoginDialog, infoDialogOpen, infoDialogTab, closeInfoDialog, bottomToolsOpen, setBottomToolsOpen } = useUIStore();
  const { drawerOpen, drawerContent, closeDrawer } = useNavigationStore();
  const isYearDialogOpen = useTimelineStore((state) => state.isYearDialogOpen);
  const isAutoplayMenuOpen = useTimelineStore((state) => state.isAutoplayMenuOpen);
  const isSearchOpen = useTimelineStore((state) => state.isSearchOpen);

  /**
   * Handles closing the right drawer and clearing URL params.
   * Requirement 2.7: WHEN the close button is clicked, THE RightDrawer SHALL close
   * Requirement 2.9: WHEN the RightDrawer closes, THE System SHALL remove type and value from URL
   */
  const handleRightDrawerClose = useCallback(() => {
    closeRightDrawer();
    clearURLParams(['type', 'value']);
  }, [closeRightDrawer]);

  const closeBottomMenu = useCallback(() => {
    if (bottomToolsOpen) setBottomToolsOpen(false);
    else closeDrawer();
  }, [bottomToolsOpen, closeDrawer, setBottomToolsOpen]);

  const menuTitle = bottomToolsOpen
    ? t('nav.tools', 'Outils')
    : drawerContent === 'layers'
      ? t('nav.layers', 'Couches')
      : drawerContent === 'collections'
        ? t('nav.collections', 'Collections')
        : drawerContent === 'settings'
          ? t('nav.configuration', 'Configuration')
          : drawerContent === 'discover'
            ? t('nav.discover', 'Découvrir')
            : t('nav.downloads', 'Téléchargements');

  // Préchargement des années voisines, activé uniquement dans l'application.
  useEffect(() => {
    useMapStore.getState().setPrefetchEnabled(true);
    return () => useMapStore.getState().setPrefetchEnabled(false);
  }, []);

  // Un drawer ouvre toujours la voie : la feuille Outils se referme.
  useEffect(() => {
    if (drawerOpen || rightDrawerOpen) setBottomToolsOpen(false);
  }, [drawerOpen, rightDrawerOpen, setBottomToolsOpen]);

  // Sur mobile, les deux drawers ne coexistent pas : le panneau de droite reste.
  useEffect(() => {
    if (!drawerOpen || !rightDrawerOpen) return;
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) {
      handleRightDrawerClose();
    }
  }, [drawerOpen, handleRightDrawerClose, rightDrawerOpen]);

  // Une modale reste au-dessus de tout et rend les calques secondaires inertes.
  useEffect(() => {
    if (!infoDialogOpen && !loginDialogOpen && !isYearDialogOpen) return;
    setBottomToolsOpen(false);
    useTimelineStore.setState({ isAutoplayMenuOpen: false, isSearchOpen: false });
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) {
      closeDrawer();
      closeRightDrawer();
    }
  }, [closeDrawer, closeRightDrawer, infoDialogOpen, isYearDialogOpen, loginDialogOpen, setBottomToolsOpen]);

  // Un seul popover à la fois : Outils, lecture auto ou recherche d'épopées.
  useEffect(() => {
    if (bottomToolsOpen && (isAutoplayMenuOpen || isSearchOpen)) {
      useTimelineStore.setState({ isAutoplayMenuOpen: false, isSearchOpen: false });
    } else if (!bottomToolsOpen && (isAutoplayMenuOpen || isSearchOpen)) {
      setBottomToolsOpen(false);
    }
  }, [bottomToolsOpen, isAutoplayMenuOpen, isSearchOpen, setBottomToolsOpen]);

  // Échap ferme uniquement la couche la plus haute.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (isYearDialogOpen) useTimelineStore.setState({ isYearDialogOpen: false });
      else if (infoDialogOpen) closeInfoDialog();
      else if (loginDialogOpen) closeLoginDialog();
      else if (isAutoplayMenuOpen) useTimelineStore.setState({ isAutoplayMenuOpen: false });
      else if (isSearchOpen) useTimelineStore.setState({ isSearchOpen: false });
      else if (bottomToolsOpen) setBottomToolsOpen(false);
      else if (rightDrawerOpen) handleRightDrawerClose();
      else if (drawerOpen) closeDrawer();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [bottomToolsOpen, closeDrawer, closeInfoDialog, closeLoginDialog, drawerOpen, handleRightDrawerClose, infoDialogOpen, isAutoplayMenuOpen, isSearchOpen, isYearDialogOpen, loginDialogOpen, rightDrawerOpen, setBottomToolsOpen]);

  const embed = useEmbedMode();

  return (
    <div
      data-testid="app-shell"
      className={`${styles['shell'] ?? ''} ${className ?? ''}`.trim()}
      data-embed={embed ? '1' : undefined}
    >
      <h1 className={styles['srOnly']}>Vectemporel — Atlas historique interactif</h1>
      {/* Header hidden - production uses sidebar logo as branding */}
      {/* <Header /> */}
      
      {/* Loading bar at top of viewport */}
      <LoadingBar />
      
      <div className={styles['body']}>
        <MainContent>
          {children}
        </MainContent>

        
        {/* Right drawer for province/marker details */}
        {/* Requirement 2.1: WHEN a province is clicked, THE RightDrawer SHALL open */}
        {/* Requirement 2.2: WHEN the RightDrawer opens, THE MapView SHALL reduce its width by 25% */}
        <RightDrawer
          isOpen={rightDrawerOpen}
          content={rightDrawerContent}
          onClose={handleRightDrawerClose}
        />
      </div>
      
      {!embed && (
        <Suspense fallback={null}>
          <Timeline />
        </Suspense>
      )}

      <BottomMenu open={drawerOpen || bottomToolsOpen} title={menuTitle} onClose={closeBottomMenu}>
        {bottomToolsOpen ? (
          <ToolsPanel onClose={closeBottomMenu} />
        ) : (
          <>
            {drawerContent === 'layers' && <LayersContent onClose={closeBottomMenu} />}
            {drawerContent === 'collections' && <CollectionsContent onClose={closeBottomMenu} />}
            {drawerContent === 'downloads' && <DownloadManager />}
            {drawerContent === 'settings' && <SettingsContent onClose={closeBottomMenu} />}
            {drawerContent === 'discover' && <DiscoverPage />}
          </>
        )}
      </BottomMenu>

      {!embed && <BottomDock />}

      {/* Lien profond : une cible dans l'URL rouvre le lecteur au chargement. */}
      <DeepLinkReader />

      <LoginDialog isOpen={loginDialogOpen} onClose={closeLoginDialog} />
      <InfoDialog isOpen={infoDialogOpen} onClose={closeInfoDialog} initialTab={infoDialogTab} />

      <PlaceReader />
      <TrailButton />
    </div>
  );
};

export default AppShell;
