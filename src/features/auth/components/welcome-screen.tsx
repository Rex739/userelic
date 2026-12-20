import { CircleDollarSign, Landmark } from "lucide-react";
import { GoogleSignIn } from "./google-sign-in";
import { MobileSignIn } from "./mobile-sign-in";

function Brand() {
  return (
    <div className="login-brand" aria-label="userelic">
      <svg aria-hidden="true" className="login-brand-mark" viewBox="0 0 104 104" fill="none">
        <path d="M29.3 94.3a50 50 0 1 1 45.4 0l-6.2-18.5a30.5 30.5 0 1 0-33 0l-6.2 18.5Z" fill="currentColor" />
        <path d="M52 57a10 10 0 0 0-5.8 18.1L41.5 93h21l-4.7-17.9A10 10 0 0 0 52 57Z" fill="currentColor" />
      </svg>
      <span>userelic<span className="login-brand-dot">.</span></span>
    </div>
  );
}

export function WelcomeScreen() {
  return (
    <main className="login-page">
      <div className="login-shell">
        <section className="signin-panel" aria-labelledby="signin-heading">
          <Brand />
          <div className="signin-panel-content">
            <span className="signin-eyebrow">WELCOME TO USERELIC</span>
            <h2 id="signin-heading" className="signin-title">Let’s get started.</h2>
            <p className="signin-description">Sign in or create an account to start exploring.</p>
            <GoogleSignIn />
          </div>
          <p className="signin-panel-footer">A new perspective on your money.</p>
        </section>

        <section className="login-hero" aria-labelledby="login-heading">
          <div className="mobile-brand"><Brand /></div>
          <div className="hero-copy">
            <span className="hero-eyebrow"><span /> A LITTLE MORE POSSIBLE</span>
            <h1 id="login-heading">Make more of <em>your money.</em></h1>
            <p>Invest in real-world assets and access funds when you need them.</p>
            <MobileSignIn />
          </div>
          <div className="hero-features" aria-label="Platform features">
            <div><Landmark size={20} aria-hidden="true" /><span>Invest in assets</span></div>
            <div><CircleDollarSign size={20} aria-hidden="true" /><span>Explore liquidity</span></div>
          </div>
        </section>
      </div>
    </main>
  );
}
