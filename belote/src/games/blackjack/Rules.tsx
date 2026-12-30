// ── Les règles du blackjack, telles que ce serveur les applique ──────────────
// Aucune table au monde n'a exactement les mêmes : celles qui varient — la carte
// cachée, le 17 souple, l'abandon — sont écrites noir sur blanc.

export default function Rules() {
  return (
    <div className="rules">
      <p className="hint">
        De un à huit joueurs, <strong>tous contre le croupier</strong> : ce que
        font les autres ne vous prend rien. Il s'agit d'approcher vingt et un de
        plus près que lui, sans jamais le dépasser.
      </p>

      <h3>Ce que valent les cartes</h3>
      <table className="rules-table">
        <tbody>
          <tr><th>2 à 10</th><td>leur valeur</td></tr>
          <tr><th>Valet, dame, roi</th><td>10</td></tr>
          <tr><th>As</th><td>11, ou 1 si l'on dépasserait 21</td></tr>
        </tbody>
      </table>
      <p>
        Un as et une carte de dix d'entrée, c'est un <strong>blackjack</strong> :
        il bat tout autre 21.
      </p>

      <h3>Une main</h3>
      <p>
        Tout le monde mise <strong>en même temps</strong>, puis reçoit deux cartes
        visibles. Le croupier en prend deux aussi, dont une cachée. Chacun joue à
        son tour, puis le croupier retourne sa carte et joue la sienne.
      </p>
      <p>
        On peut <strong>passer</strong> une main : on ne mise rien, on ne reçoit
        rien.
      </p>

      <h3>À votre tour</h3>
      <ul>
        <li><strong>Carte</strong> : en demander une de plus. Au-delà de 21, la mise est perdue.</li>
        <li><strong>Rester</strong> : garder ce qu'on a.</li>
        <li>
          <strong>Doubler</strong> : remettre une mise et recevoir une seule
          dernière carte. Sur ses deux premières cartes, quelles qu'elles soient.
        </li>
        <li>
          <strong>Séparer</strong> : deux cartes de même valeur deviennent deux
          mains, contre une seconde mise. Jusqu'à quatre mains, et l'on peut
          doubler ensuite. Deux as séparés ne reçoivent qu'une carte chacun, et
          un 21 après séparation n'est pas un blackjack.
        </li>
        <li>
          <strong>Abandonner</strong> : rendre ses deux premières cartes et
          récupérer la moitié de sa mise.
        </li>
        <li>
          <strong>Assurance</strong> : quand le croupier montre un as, on peut
          parier la moitié de sa mise qu'il a blackjack. Payé 2 pour 1.
        </li>
      </ul>

      <h3>Le croupier</h3>
      <p>
        Il n'a aucun choix : il tire jusqu'à 16 et <strong>reste à 17</strong>,
        même avec un as compté onze. S'il montre un as ou une carte de dix, il
        regarde sa carte cachée avant que quiconque ne joue ; s'il a blackjack, la
        main s'arrête là, et l'on ne perd que sa mise de départ.
      </p>

      <h3>Ce que ça paie</h3>
      <table className="rules-table">
        <tbody>
          <tr><th>Blackjack</th><td>3 pour 2</td></tr>
          <tr><th>Main gagnante</th><td>1 pour 1</td></tr>
          <tr><th>Égalité</th><td>la mise est rendue</td></tr>
          <tr><th>Assurance</th><td>2 pour 1</td></tr>
          <tr><th>Abandon</th><td>la moitié est rendue</td></tr>
        </tbody>
      </table>
      <p className="hint">Un demi-jeton s'arrondit en faveur du joueur.</p>

      <h3>La partie</h3>
      <p>
        L'argent de départ, la mise minimum et le nombre de mains se règlent dans
        le salon. Un joueur à qui il reste moins que le minimum peut encore miser
        tout ce qu'il a ; à zéro, il est <strong>ruiné</strong> et regarde. La
        partie s'arrête à la dernière main, ou quand tous les joueurs sont ruinés.
      </p>
      <p className="hint">
        Le sabot contient six paquets, rebattus entre deux mains. Si vous vous
        absentez, on ne mise jamais à votre place : votre siège passe son tour.
      </p>
    </div>
  );
}
