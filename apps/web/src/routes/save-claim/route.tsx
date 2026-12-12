import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { SaveQrCollector } from '@gm/device-sync/save-qr-decode';

import type { ScreenRoute } from '../../app/screen';
import { StudioBackdrop } from '../../app/StudioChrome';
import { GlassButton } from '../../components/glass';
import { useSession } from '../../lib/api/session';
import { type Claim, decodeClaim, saveClaimPath, scanClaim } from './claim';
import { SaveClaimPreview } from './SaveClaimPreview';
import { signInForSave, storePendingClaim, takePendingClaim } from './pending-claim';
import { useQrCamera } from './useQrCamera';
import './save-claim.css';

const unreadable = 'This save QR could not be read.';
const cameraNotice = {
  denied: 'Camera access was denied. Allow access in your browser settings and try again.',
  unavailable: 'The camera is unavailable.',
  interrupted: 'The scan was interrupted. Start again with the full QR sequence.',
  expired: 'The scan timed out. Start again with the full QR sequence.',
};

function SaveClaimRoute() {
  const location = useLocation();
  const { hash, search } = location;
  const navigate = useNavigate();
  const { data: session, isPending } = useSession();
  const pending = new URLSearchParams(search).get('pending');
  const [claim, setClaim] = useState<Claim | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState('');
  const [scanning, setScanning] = useState(false);
  const collector = useRef<SaveQrCollector | null>(null);
  const handledLocation = useRef<typeof location | null>(null);
  const signInClaim = useRef<Claim | null>(null);

  function stopScan() {
    collector.current = null;
    setScanning(false);
  }

  useLayoutEffect(() => {
    if (!hash && !pending) handledLocation.current = null;
    if (handledLocation.current === location || (!hash && !(pending && session && !isPending))) return;
    handledLocation.current = location;
    // Clear the fragment before doing any work with the payload and keep the router in sync.
    window.history.replaceState(window.history.state, '', saveClaimPath);
    void navigate(saveClaimPath, { replace: true });
    const payload = hash ? hash.slice(1) : takePendingClaim(pending!);
    const decoded = payload ? decodeClaim(payload) : null;
    stopScan();
    setClaim(decoded);
    setAttempt((current) => current + 1);
    setNotice(decoded ? '' : hash ? unreadable : 'This sign-in link no longer has a save. Scan your handheld again.');
  }, [hash, isPending, location, navigate, pending, session]);

  useEffect(() => {
    if (!claim || session || isPending || signInClaim.current === claim) return;
    signInClaim.current = claim;
    const nonce = storePendingClaim(claim.payload);
    if (nonce) void navigate(signInForSave(nonce), { replace: true });
    else setNotice('Sign in, then scan the save again.');
  }, [claim, isPending, navigate, session]);

  const video = useQrCamera(
    scanning,
    (frame) => {
      const decoded = collector.current && scanClaim(collector.current, frame);
      if (!decoded) return false;
      stopScan();
      setClaim(decoded);
      setAttempt((current) => current + 1);
      return true;
    },
    (reason) => {
      stopScan();
      setNotice(cameraNotice[reason]);
    },
  );

  function startScan() {
    collector.current = new SaveQrCollector();
    setNotice('');
    setScanning(true);
  }

  return (
    <main className="save-claim">
      <StudioBackdrop />
      <div className="save-claim-page">
        <header>
          <h1>Claim a save</h1>
        </header>
        {claim && session && !isPending && !hash ? (
          <SaveClaimPreview
            key={`${session.session.id}:${attempt}`}
            claim={claim}
            session={session}
            onReset={() => {
              setClaim(null);
              setNotice('');
            }}
          />
        ) : claim || (pending && !session) ? (
          <div className="save-claim-body">
            {notice && <p role="alert">{notice}</p>}
            {isPending ? (
              <p role="status">Checking sign-in…</p>
            ) : (
              <Link className="ogm-glass-button ogm-tone-go ogm-size-lg ogm-block" to={signInForSave(pending)} replace>
                Sign in
              </Link>
            )}
          </div>
        ) : (
          <>
            <div className="save-claim-body">
              {notice && <p role="alert">{notice}</p>}
              {scanning ? (
                <>
                  <video className="save-claim-camera" ref={video} playsInline muted />
                  <p role="status">Point your camera at the numbered codes on your handheld.</p>
                </>
              ) : (
                <p>Scan the save QR on your handheld, or use Wi-Fi sync.</p>
              )}
            </div>
            <footer>
              <GlassButton size="lg" tone="go" block onClick={scanning ? stopScan : startScan}>
                {scanning ? 'Stop scanning' : 'Scan with camera'}
              </GlassButton>
            </footer>
          </>
        )}
      </div>
    </main>
  );
}

export const route: ScreenRoute = {
  path: saveClaimPath,
  element: <SaveClaimRoute />,
  chrome: 'bare',
  auth: 'none',
};
