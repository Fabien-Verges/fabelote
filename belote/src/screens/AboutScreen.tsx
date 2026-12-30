// ── À propos ─────────────────────────────────────────────────────────────────
// Les cartes, les avatars et les émojis viennent de projets libres. Cette page
// est la contrepartie de leurs licences, et la façon la moins pénible de la
// tenir à jour : chaque nouveau paquet de cartes ajoute une entrée ici, à côté
// de son fichier de licence dans public/.

import FeltBackdrop from '../components/FeltBackdrop';
import { APP_NAME } from '../lib/app';
import { setState } from '../store';

interface Credit {
  what:    string;
  who:     string;
  licence: string;
  href:    string;
  /** Le texte de licence servi tel quel, quand il est embarqué. */
  local?:  string;
}

const CREDITS: Credit[] = [
  {
    what: 'Les cartes à jouer',
    who: 'David Bellot et les contributeurs de « svg-cards » — portrait français, extrait et compressé',
    licence: 'LGPL 2.1',
    href: 'https://github.com/htdebeer/SVG-cards',
    local: '/deck-LICENSE.txt',
  },
  {
    what: 'Les cartes de tarot',
    who: '« Deck of french tarot playing cards » — freesvg.org',
    licence: 'Domaine public',
    href: 'https://freesvg.org/deck-of-french-tarot-playing-cards',
    local: '/tarot-LICENSE.txt',
  },
  {
    what: 'Les émojis animés',
    who: 'Google — Noto Animated Emoji',
    licence: 'CC BY 4.0',
    href: 'https://github.com/googlefonts/noto-emoji',
    local: '/emoji-LICENSE.txt',
  },
  {
    what: 'Les avatars',
    who: 'DiceBear',
    licence: 'CC0 1.0',
    href: 'https://www.dicebear.com/',
  },
  {
    what: 'Les bibliothèques logicielles',
    who: 'React, Motion, socket.io, lottie-web, et celles dont elles dépendent',
    licence: 'MIT et assimilées',
    href: 'https://opensource.org/license/mit',
    local: '/licences.txt',
  },
];

export default function AboutScreen() {
  return (
    <div className="screen about">
      <FeltBackdrop />

      <header className="room-head">
        <div>
          <h1>À propos</h1>
          <p className="room-sub">{APP_NAME}, et ce qui la fait tourner</p>
        </div>
        <div className="head-actions">
          <button className="btn ghost" onClick={() => setState({ route: 'app' })}>
            Retour
          </button>
        </div>
      </header>

      <section className="panel">
        <h2>Merci à</h2>
        <p className="hint">
          {APP_NAME} s'appuie sur des travaux libres. Les voici, avec leur licence.
        </p>
        <dl className="credits">
          {CREDITS.map((c) => (
            <div className="credit" key={c.what}>
              <dt>{c.what}</dt>
              <dd>
                {c.who}
                <br />
                <a href={c.href} target="_blank" rel="noreferrer noopener">{c.licence}</a>
                {c.what === 'Les cartes à jouer' && (
                  <>
                    {' · '}
                    <a href="/deck-NOTICE.txt" target="_blank" rel="noreferrer noopener">ce qui a été modifié</a>
                  </>
                )}
                {c.local && (
                  <>
                    {' · '}
                    <a href={c.local} target="_blank" rel="noreferrer noopener">texte de la licence</a>
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
