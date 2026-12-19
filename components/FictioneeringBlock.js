'use client';
import { useState, useEffect, useRef } from 'react';

export default function FictioneeringBlock({ prefillEmail = '' }) {
  const [email, setEmail] = useState(prefillEmail);
  const editedRef = useRef(false);

  useEffect(() => {
    if (!editedRef.current) setEmail(prefillEmail);
  }, [prefillEmail]);

  return (
    <div className="fic-block">
      <div className="fic-text">
        <span className="kicker">Fictioneering</span>
        <p className="fic-heading">Learn how to apply your story.</p>
        <p className="fic-desc">Weekly essays on using fiction to make real decisions. Free.</p>
      </div>
      <div className="fic-form-wrap">
        <form
          method="post"
          target="_blank"
          rel="noopener"
          action="https://fictioneering-newsletter.themohammadkhan.com/api/v1/free?nojs=true"
          className="ficblock-form"
        >
          <input type="hidden" name="first_url" value="https://fictioneering-newsletter.themohammadkhan.com/?utm_source=story-map" />
          <input type="hidden" name="source" value="subscribe-page" />
          <label htmlFor="fic-email" className="sr-only">Your email address</label>
          <input
            id="fic-email"
            name="email"
            type="email"
            required
            autoComplete="email"
            placeholder="Your email address"
            className="ficblock-email"
            value={email}
            onChange={(e) => { editedRef.current = true; setEmail(e.target.value); }}
          />
          <button type="submit" className="ficblock-btn">
            Subscribe
            <span className="sr-only"> (opens in a new tab)</span>
          </button>
        </form>
      </div>
    </div>
  );
}
