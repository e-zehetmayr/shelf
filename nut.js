// Rough protein and fibre estimates from a recipe's ingredient lines.
// Values are grams per 100 g of the food as it is weighed in recipes
// (dry pasta, rice, lentils; cooked/drained for canned legumes).
// [pattern, protein, fibre, grams per piece (for "3 eggs"), cooked values for legumes {p, f}]
const W = s => `(?<![a-zäöüß])(?:${s})`;
const T = [
  // things that would otherwise match a bigger word
  ["brühe|broth|stock|bouillon|suppe|fond|wasser|water|essig|vinegar|sugar|zucker|öl|oil|salz|salt", 0, 0],
  ["vanilleschote|vanilla bean|vanillezucker|vanilla", 0, 0],
  ["rice vinegar|reisessig|rice wine|reiswein|mirin|rice syrup|reissirup|maissirup|corn syrup", 0, 0],
  ["fish sauce|fischsauce|oyster sauce|austernsauce|soy sauce|sojasauce|sojasoße|soja sauce|tamari", 0, 0],
  ["coconut milk|kokosmilch", 2, 0],
  ["condensed milk|kondensmilch", 8, 0],
  ["peanut butter|erdnussbutter|erdnussmus", 25, 6],
  ["cream cheese|frischkäse|philadelphia", 6, 0],
  ["sour cream|sauerrahm|schmand|crème fraîche|creme fraiche|creme fraîche", 2.5, 0],
  ["sweet potato|süßkartoffel|süsskartoffel", 1.6, 3, 200],
  ["tomato paste|tomatenmark", 4, 4],
  ["spring onion|frühlingszwiebel|scallion", 1.8, 2.6, 15],
  ["paprikapulver|paprika edelsüß|paprika scharf|smoked paprika|paprika powder|geräuchertes paprika", 14, 35],
  ["potato starch|kartoffelstärke|maisstärke|cornstarch|corn starch|cornflour|speisestärke|stärke", 0.3, 0.5],
  ["chickpea flour|kichererbsenmehl|besan", 22, 10],
  ["vollkornmehl|whole wheat flour|wholemeal|whole-wheat flour", 13, 11],
  ["roggenmehl|rye flour", 9, 10],
  ["bean sprout|sojasprossen|sprossen", 3, 1.8],
  ["green beans|grüne bohnen|fisolen|string beans", 1.8, 3],
  ["kürbiskern|pumpkin seed", 30, 6],
  ["rice noodle|reisnudel|glasnudel|glass noodle", 6, 1.6],
  ["egg noodle|eiernudel|lo mein|ramen", 12, 3],
  ["rice cake|reiskuchen|tteok", 4, 0.5],
  ["eigelb|dotter|egg yolk|yolk", 16, 0, 18],
  ["eiweiß|eiweiss|eiklar|egg white", 11, 0, 33],
  ["dark chocolate|zartbitter|kuvertüre|schokolade|chocolate|schoko", 8, 10],
  ["kakao|cocoa", 20, 33],
  ["buttermilch|buttermilk", 3.3, 0],
  ["greek yog|griechisch", 9, 0],
  ["nutritional yeast|hefeflocken", 50, 20],
  // plant proteins
  ["tvp|soy granul|sojagranulat|soja-granulat|sojaschnetzel|soja schnetzel|textured", 50, 18],
  ["tofu", 15, 2],
  ["tempeh", 19, 5],
  ["seitan", 25, 1],
  ["edamame", 11, 5],
  ["linse|lentil", 24, 11, 0, { p: 9, f: 8 }],
  ["kichererbse|chickpea|garbanzo", 19, 17, 0, { p: 7, f: 7 }, true],
  ["kidney|cannellini|black bean|borlotti|weiße bohnen|weisse bohnen|bohnen|beans|bean", 22, 16, 0, { p: 7, f: 6 }, true],
  ["peas|erbsen", 5, 5],
  ["tahini|tahin|sesampaste", 17, 9],
  ["hummus", 8, 6],
  // nuts and seeds
  ["walnu|walnuss|walnüsse", 15, 7],
  ["almond|mandel", 21, 12],
  ["hazelnut|haselnu|haselnüsse", 15, 10],
  ["cashew", 18, 3],
  ["peanut|erdnuss|erdnüsse", 26, 9],
  ["pistach|pistazie", 20, 10],
  ["pine nut|pinienkern", 14, 4],
  ["chia", 17, 34],
  ["flax|leinsamen", 18, 27],
  ["sesam|sesame", 18, 12],
  ["sunflower seed|sonnenblumenkern", 21, 9],
  ["nüsse|nuts|kerne", 17, 8],
  // grains
  ["oat|hafer", 13, 10],
  ["quinoa", 14, 7],
  ["bulgur", 12, 18],
  ["couscous", 13, 5],
  ["polenta|maisgrieß", 8, 4],
  ["gnocchi", 4, 1.5],
  ["breadcrumb|semmelbrösel|panko", 13, 4],
  ["tortilla|wrap", 8, 3, 40],
  ["löffelbiskuit|ladyfinger|savoiardi", 8, 1],
  ["pasta|nudel|spaghetti|penne|fusilli|orecchiette|lasagne|tagliatelle|rigatoni|farfalle|tarhonya|spätzle", 12, 3],
  ["mehl|flour", 10, 3],
  ["bread|brot|toast|semmel|bun|roll|baguette|ciabatta", 9, 4, 60],
  ["reis|rice|klebreis|risotto", 7, 1],
  // dairy and eggs
  ["milch|milk", 3.4, 0],
  ["skyr", 11, 0],
  ["yogurt|yoghurt|joghurt|jogurt", 4, 0],
  ["quark|topfen", 12, 0],
  ["ricotta", 11, 0],
  ["mascarpone", 5, 0],
  ["feta", 14, 0],
  ["mozzarella", 18, 0],
  ["parmesan|parmigiano|grana|pecorino", 33, 0],
  ["halloumi", 22, 0],
  ["cheese|käse|gouda|emmentaler|cheddar|bergkäse", 25, 0],
  ["cream|obers|sahne", 2.4, 0],
  ["butter", 0.7, 0],
  ["eier|egg|ei", 13, 0, 55],
  // meat and fish (for recipes cooked for others)
  ["chicken|huhn|hühner|hähnchen|hendl|oberkeule|drumstick|pute|turkey", 20, 0, 170],
  ["faschiert|hackfleisch|mince|ground beef", 19, 0],
  ["rinderfilet|beef|rind|steak|sirloin", 21, 0],
  ["speck|pancetta|bacon|prosciutto|schinken|ham|lardons", 15, 0],
  ["pork|schwein", 20, 0],
  ["lachs|salmon", 20, 0],
  ["thunfisch|tuna", 25, 0],
  ["shrimp|garnel|prawn", 24, 0],
  ["sardell|anchov", 25, 0],
  ["fish|fisch", 20, 0],
  // vegetables
  ["spinach|spinat", 2.9, 2.2],
  ["broccoli|brokkoli|broccolini", 3, 2.6, 300],
  ["mais|corn", 3, 2.5],
  ["kartoffel|potato|erdäpfel|erdapfel", 2, 2, 150],
  ["karotte|carrot|möhre|karotten", 0.9, 2.8, 70],
  ["schalotte|shallot", 1.5, 1.7, 30],
  ["zwiebel|onion|perlzwiebel", 1.1, 1.7, 110],
  ["knoblauch|garlic", 6, 2, 5],
  ["passata|passiert|crushed tomato|stückige tomaten|dosentomaten|eiertomaten|tomaten|tomato|paradeiser|san marzano|kirschtomate|cherry tomato", 1.2, 1.3, 120],
  ["zucchini|courgette", 1.2, 1, 200],
  ["aubergine|melanzani|eggplant", 1, 3, 300],
  ["paprika|bell pepper|capsicum|spitzpaprika|pepper", 1, 2, 160],
  ["pilz|mushroom|champignon|shiitake|enoki|shimeji|oyster|steinpilz", 3, 1],
  ["karfiol|cauliflower|blumenkohl", 1.9, 2, 800],
  ["kohl|cabbage|kraut|wirsing", 1.3, 2.5],
  ["kürbis|pumpkin|squash|hokkaido", 1, 1.5],
  ["spargel|asparagus", 2.2, 2],
  ["mangold|chard", 1.8, 1.6],
  ["lauch|leek|porree", 1.5, 1.8, 200],
  ["rucola|arugula|rocket|salat|lettuce", 2, 1.5],
  ["gurke|cucumber", 0.7, 0.5, 300],
  ["sellerie|celery", 0.7, 1.6, 40],
  ["avocado", 2, 7, 150],
  ["seetang|seaweed|wakame|nori", 6, 5],
  // fruit
  ["banane|banana", 1.1, 2.6, 120],
  ["apfel|apple|äpfel", 0.3, 2.4, 180],
  ["marille|aprikose|apricot", 1.4, 2, 40],
  ["mango", 0.8, 1.6, 300],
  ["beere|berries|berry|himbeer|heidelbeer|erdbeer|blueberr|raspberr|strawberr", 0.8, 4],
  ["granatapfel|pomegranate", 1.7, 4],
  ["pfirsich|peach|nektarine|nectarine", 0.9, 1.5, 150],
  ["dattel|dates", 2, 8],
  ["orange", 0.9, 2.4, 150],
  ["zitrone|lemon|limette|lime", 0.4, 0, 0],
  // known to add (almost) nothing
  ["salz|salt|pfeffer|öl|oil|zucker|sugar|honig|honey|sirup|syrup|essig|vinegar|wein|wine|wasser|water|brühe|broth|stock|suppe|backpulver|baking|natron|soda|hefe|yeast|gewürz|spice|zimt|cinnamon|kreuzkümmel|cumin|oregano|chili|curry|thymian|thyme|rosmarin|rosemary|basilikum|basil|petersil|parsley|koriander|coriander|cilantro|minze|mint|lorbeer|bay|muskat|nutmeg|ingwer|ginger|zitronengras|lemongrass|galgant|galangal|kaffir|gochujang|gochu|miso|senf|mustard|ketchup|mayo|marmelade|konfitüre|jam|eis|ice|kaffee|coffee|espresso|tee|tea|cognac|rum|schnittlauch|chives|dill|perilla|kimchi|kapern|caper|oliven|olive|rotwein|weißwein|lebkuchengewürz|instant", 0, 0]
].map(([pat, p, f, piece = 0, cooked = null, cookedDefault = false]) => ({ re: new RegExp(W(pat), "i"), p, f, piece, cooked, cookedDefault }));

const FR = { "½": .5, "¼": .25, "¾": .75, "⅓": 1 / 3, "⅔": 2 / 3 };
function num(s) { if (FR[s]) return FR[s]; if (s.includes("/")) { let t = 0; for (const x of s.trim().split(/\s+/)) { if (x.includes("/")) { const [a, b] = x.split("/"); t += a / b; } else t += +x; } return t; } return parseFloat(s.replace(",", ".")); }
const UNITS = [
  [/^(g|gr|gramm|grams?)$/i, 1], [/^kg$/i, 1000], [/^(dkg|dag)$/i, 10], [/^ml$/i, 1], [/^(l|liter|litre|liters|litres)$/i, 1000], [/^dl$/i, 100], [/^cl$/i, 10],
  [/^(el|tbsp|tbs|esslöffel|tablespoons?)$/i, 15], [/^(tl|tsp|teelöffel|kaffeelöffel|teaspoons?)$/i, 5], [/^(cups?|becher|tassen?)$/i, 240],
  [/^(dosen?|cans?|tins?)$/i, "can"], [/^(pkg|pkg\.|packung|päckchen|pack|packet)$/i, 100], [/^(bund|bunch)$/i, 50], [/^(handvoll|handful|hand)$/i, 30],
  [/^(prise|pinch)$/i, 0.5], [/^(zehen?|cloves?)$/i, 5], [/^(scheiben?|slices?)$/i, 30], [/^(stück|stk|pieces?|stange|stangen|stalks?)$/i, "piece"],
  [/^(oz)$/i, 28], [/^(lbs?)$/i, 454]
];
function food(line) { for (const t of T) if (t.re.test(line)) return t; return null; }

/** Estimate per serving. Returns {p, f, matched, total} or null when nothing could be read. */
export function estimate(ingredients, servings) {
  const lines = String(ingredients || "").split("\n").map(x => x.trim()).filter(Boolean);
  let P = 0, Fb = 0, matched = 0, considered = 0;
  for (const raw of lines) {
    const l = raw.toLowerCase();
    const m = l.match(/^\s*(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔])(?:\s*(?:-|–|bis|to|or|oder)\s*(\d+(?:[.,]\d+)?))?\s*([a-zäöüß.]+)?\s*([a-zäöüß.]+)?/i);
    const fd = food(l);
    if (!m) { if (fd && (fd.p || fd.f)) considered++; continue; }
    considered++;
    if (!fd) continue;
    if (!fd.p && !fd.f) { matched++; continue; }
    let q = num(m[1]); if (m[2]) q = (q + num(m[2].replace(",", "."))) / 2;
    let unit = null, uw = (m[3] || "").replace(/\.$/, "");
    if (uw === "hand" && m[4] === "voll") uw = "handvoll";
    for (const [re, v] of UNITS) if (re.test(uw)) { unit = v; break; }
    const cookedHint = /dose|can|tin|gekocht|cooked|abgetropft|drained|vorgekocht/.test(l), dryHint = /dry|dried|getrocknet|trocken|roh|raw/.test(l);
    let grams;
    if (unit === "can") {
      const each = l.match(/\((\d+)\s*g/); const w = each ? +each[1] : 400;
      grams = q * (fd.cooked ? w * 0.6 : w);
    } else if (unit === "piece" || unit === null) {
      if (!fd.piece) continue;
      grams = q * fd.piece;
    } else grams = q * unit;
    let p = fd.p, f = fd.f;
    if (fd.cooked && (unit === "can" || cookedHint || (fd.cookedDefault && !dryHint))) { p = fd.cooked.p; f = fd.cooked.f; }
    P += grams * p / 100; Fb += grams * f / 100; matched++;
  }
  if (!matched || (!P && !Fb)) return null;
  const sv = +servings > 0 ? +servings : 1;
  return { p: Math.round(P / sv), f: Math.round(Fb / sv), matched, total: considered, noServings: !(+servings > 0) };
}
