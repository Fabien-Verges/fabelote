// ── Les règles de la coinche, telles que ce serveur les applique ─────────────
// Comme pour la belote : en JSX, à côté du board. Le serveur possède ce qu'il
// valide, le client ce qu'il rend.
//
// Le décompte varie beaucoup d'une table à l'autre. Celui d'ici est écrit noir
// sur blanc, parce que c'est exactement ce qu'un joueur vient vérifier après
// avoir perdu 280 points d'un coup.

export default function Rules() {
  return (
    <div className="rules">
      <p className="hint">
        La belote où l'on annonce ce qu'on va faire. À quatre, en deux équipes :
        les sièges qui se font face jouent ensemble. Huit cartes chacun, trois,
        trois et deux, et pas de carte retournée.
      </p>

      <h3>Les enchères</h3>
      <p>
        Chacun son tour, en partant de la gauche du donneur : passer, ou annoncer
        un contrat — un nombre de points de 80 à 160, et une couleur. Chaque
        annonce doit être <strong>strictement supérieure</strong> à la précédente ;
        annoncer le même nombre dans une autre couleur ne départage rien.
      </p>
      <p>
        Trois passes après une annonce ferment les enchères. Quatre passes
        d'entrée et la main est jetée : le joueur suivant redonne.
      </p>
      <p>
        Le <strong>capot</strong> est un contrat à part : il vaut 250, et il faut
        les huit plis — pas 250 points.
      </p>

      <h3>Coincher</h3>
      <p>
        Un adversaire du preneur peut <strong>coincher</strong> : il parie que le
        contrat ne passera pas, et tout ce qui se marque à cette donne est
        doublé. Le preneur a alors un mot à dire — <strong>surcoincher</strong>,
        et c'est le quadruple.
      </p>
      <p className="hint">
        On ne coinche pas son partenaire, et une fois coinché plus personne
        n'annonce : les enchères sont closes.
      </p>

      <h3>Sans-atout et tout-atout</h3>
      <p>
        Deux contrats en option, à activer dans les réglages du salon.
      </p>
      <ul>
        <li>
          <strong>Sans-atout</strong> : aucun atout. On fournit la couleur
          demandée si on l'a, sans obligation de monter ; sinon on se défausse
          librement — il n'y a rien avec quoi couper. L'as monte à 19 points.
        </li>
        <li>
          <strong>Tout-atout</strong> : les quatre couleurs sont atout. On fournit
          <em>et</em> on monte si on peut. Aucune couleur n'en coupe une autre, donc
          ne pas pouvoir fournir libère complètement. Le valet vaut 14, le neuf 9.
        </li>
      </ul>

      <h3>Valeur des cartes</h3>
      <table className="rules-table">
        <thead>
          <tr><th /><th>ordre croissant</th><th>valeurs</th></tr>
        </thead>
        <tbody>
          <tr>
            <th>couleur simple</th>
            <td>7 8 9 V D R 10 A</td>
            <td>A 11 · 10 10 · R 4 · D 3 · V 2</td>
          </tr>
          <tr>
            <th>atout</th>
            <td>7 8 D R 10 A 9 V</td>
            <td>V 20 · 9 14 · A 11 · 10 10 · R 4 · D 3</td>
          </tr>
          <tr>
            <th>sans-atout</th>
            <td>7 8 9 V D R 10 A</td>
            <td>A 19 · 10 10 · R 4 · D 3 · V 2</td>
          </tr>
          <tr>
            <th>tout-atout</th>
            <td>7 8 D R 10 A 9 V</td>
            <td>V 14 · 9 9 · A 6 · 10 5 · R 3 · D 1</td>
          </tr>
        </tbody>
      </table>
      <p className="hint">
        Les quatre barèmes sont calibrés pour qu'une donne vaille toujours
        <strong> 162 points</strong>, dix de der compris. C'est ce qui permet
        d'annoncer 110 sans avoir à préciser sur quelle échelle.
      </p>

      <h3>Ce qu'on est obligé de jouer</h3>
      <ul>
        <li><strong>Fournir prime sur couper</strong>, même si un adversaire a déjà coupé.</li>
        <li><strong>À l'atout demandé, on monte</strong>, sur son partenaire aussi.</li>
        <li><strong>Partenaire maître : pas d'obligation de couper.</strong></li>
        <li><strong>Sous-coupe obligatoire</strong> quand on n'a que des atouts plus petits.</li>
      </ul>

      <h3>Le décompte</h3>
      <table className="rules-table">
        <tbody>
          <tr>
            <th>contrat rempli</th>
            <td>
              les preneurs marquent <strong>le contrat</strong>, la défense
              marque ses points de plis
            </td>
          </tr>
          <tr>
            <th>contrat chuté</th>
            <td>la défense marque <strong>162 + le contrat</strong>, les preneurs zéro</td>
          </tr>
          <tr>
            <th>coinché</th>
            <td>
              tout est doublé — et la défense ne marque plus ses plis sur un
              contrat rempli : coincher est un pari, pas un filet
            </td>
          </tr>
          <tr>
            <th>surcoinché</th>
            <td>tout est quadruplé</td>
          </tr>
        </tbody>
      </table>
      <p>
        <strong>Belote et rebelote</strong> : vingt points au joueur qui détient le
        Roi et la Dame d'atout, jamais multipliés, et acquis même en chutant. Ils
        comptent pour juger le contrat — de quoi faire un 110 qu'on n'aurait pas
        fait sans eux. Il n'y en a ni au sans-atout ni au tout-atout.
      </p>
      <p className="hint">
        Pas de litige, contrairement à la belote : un contrat est rempli ou il ne
        l'est pas, l'égalité n'existe pas.
      </p>

      <h3>Fin de partie</h3>
      <p>
        La première équipe à atteindre le score cible l'emporte. Un contrat chuté
        offre plus de 240 points d'un coup : une partie peut basculer sur une
        seule donne.
      </p>
    </div>
  );
}
