import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
const icons =
  'layout-dashboard shuffle history users building-2 user-cog scroll-text settings log-out key-round chevron-down chevron-right chevron-left plus x search pencil lock-keyhole unlock-keyhole check circle-check circle-alert circle-help shield-check shield-user shield-half fingerprint file-check-2 calendar-days clock-3 arrow-right arrow-left user-round eye eye-off menu download copy file-text list-checks trash-2 minus dices refresh-cw info layers-3 network user-round-check database clipboard-check circle-dot list-filter activity'.split(
    ' ',
  )
const use = (name) =>
  '<symbol id="' +
  name +
  '" viewBox="0 0 24 24">' +
  readFileSync('node_modules/lucide-static/icons/' + name + '.svg', 'utf8')
    .split('>\n')
    .slice(2, -2)
    .join('>\n') +
  '></symbol>'
writeFileSync(
  'public/icons.svg',
  '<svg xmlns="http://www.w3.org/2000/svg">' + icons.map(use).join('') + '</svg>',
)
copyFileSync('node_modules/lucide-static/LICENSE', 'public/LUCIDE-LICENSE.txt')
