# OnePixelOkGoGo

[English](../README.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · **Français**

## Ce bouton est-il 2 px trop bas ?

Superposez une maquette exportée de Figma ou une capture d’écran à votre page dans Chrome. Réglez la transparence, alignez les bords et mesurez l’écart avant de modifier le CSS.

**[Installer depuis le Chrome Web Store](https://chromewebstore.google.com/detail/onepixelokgogo/mgojihpngfjnhidaeoeedjbkcegddcdc)** · [Voir la démo](screenshots/quickstart.gif)

![Deux repères horizontaux indiquent 24 px au-dessus du bouton. Le repère vertical permet de vérifier l’alignement à gauche.](screenshots/measure.png)

## Vérifier la mise en page dans un seul onglet

1. Ajustez la largeur de la page à celle de la maquette et cliquez sur **OnePixelOkGoGo** dans la barre d’outils. Glissez une image dans **Layers** ou utilisez **Upload** ou **Paste**.
2. Réglez **Opacity** sur 50 %. Pour une image exportée en 2×, commencez par régler **Scale** sur `0.5`. Alignez les coins supérieurs gauches des deux cartes, puis verrouillez le calque.
3. Masquez puis affichez le calque pour repérer un décalage. Dans **Guides**, cliquez deux fois sur **+ Horizontal** et faites glisser les repères sur les bords à comparer. La distance entre deux repères parallèles voisins s’affiche automatiquement.

> Ici, les repères sont à 536 et 560 px. Si la maquette prévoit 22 px, vous pouvez signaler **« 24 px au-dessus du bouton, soit 2 px de trop »**.

## Pour les revues de maquettes

- **Layers** — Gérez jusqu’à 50 calques. Pour chacun, vous pouvez changer la visibilité, le verrouillage ou inverser les couleurs. Alignez le calque sur un bord ou au centre de la fenêtre, puis faites-le glisser en suivant les coordonnées X et Y en direct.
- **Guides** — Déplacez le panneau pour dégager la vue. Il reste accessible quand vous réduisez la fenêtre. Personnalisez la couleur, l’épaisseur et le style des repères.
- **Stockage local** — Les images et les repères sont stockés localement par onglet. Ils restent disponibles après actualisation. La fermeture de l’onglet déclenche leur suppression. En cas d’échec de l’enregistrement, cliquez sur l’alerte pour réessayer.

## Raccourcis clavier

Dans **Layers**, sélectionnez un calque visible et déverrouillé. Le verrouillage bloque le déplacement à la souris et au clavier, l’alignement et la mise à l’échelle. Les champs de saisie conservent leurs raccourcis habituels.

| macOS | Windows / Linux | Action |
| --- | --- | --- |
| ↑ ↓ ← → / ⇧ + ↑ ↓ ← → | ↑ ↓ ← → / Shift + ↑ ↓ ← → | Déplacer de 1 px ou de 10 px avec Maj |
| ⌥ S / ⌥ C | Alt+S / Alt+C | Afficher ou masquer le calque sélectionné / le verrouiller ou le déverrouiller |
| ⌥ I | Alt+I | Inverser les couleurs du calque |
| ⌥⌘ S / ⌥⌘ C | Ctrl+Alt+S / Ctrl+Alt+C | Dans Guides, afficher ou masquer les repères / les verrouiller ou les déverrouiller |

## Essayer la dernière version sur GitHub

Clonez le dépôt ou décompressez le ZIP. Dans `chrome://extensions`, activez le mode développeur, cliquez sur « Charger l’extension non empaquetée » et sélectionnez le dossier contenant `manifest.json`. Après une mise à jour, rechargez l’extension puis la page. La version du Chrome Web Store peut différer.

Les tests nécessitent Node.js, Playwright et la version de Chromium correspondante. Pour une installation partagée, indiquez le dossier `node_modules` dans `NODE_PATH`. Les tests utilisent un profil temporaire et une page locale.

```sh
node --check content.js
node tests/interaction.cjs
```

---

[Confidentialité](../PRIVACY.md) · [Signaler un problème](https://github.com/smallma/one-pixel-ok-gogo/issues)

Vous avez repéré un décalage grâce à cet outil ? Ajoutez une étoile sur GitHub ou partagez-le avec votre équipe.
