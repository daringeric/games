# The cast and the button pictures: Gemini prompts

Seven people who talk to the player, each with one job, so a face says what a
message is about before anyone reads it. For how each character sounds—archetypes,
dad-joke lanes, perspective rules, and copy caps—see [voices.md](./voices.md).

| File name | Who | Speaks up about | Color |
| --- | --- | --- | --- |
| `engineer` | Juno Trench, network engineer | Where to build next, which streets, overhead or underground, what it takes | Safety orange |
| `accountant` | Penny Ledger, accountant | Money in and out, running costs, cash running low | Teal |
| `banker` | Sterling Vault, banker | Loans, the bank's limits, payments due | Violet |
| `crew` | Gus Hoist, crew chief | Storms, cut cables, repairs, jobs finished | Butter yellow |
| `care` | Belle Ringer, customer care | Happy and unhappy customers, full cabinets, prices | Coral |
| `investor` | Preston, the investor | The return on the money, a sale, money for another town | Navy blue |
| `rival` | Rex Coax, the cable company | Price wars and poached customers | Charcoal and acid green |

The art is in: `characters/<file name>.webp` are the seven sheets as they came
from Gemini, and `characters/cast.webp` is the group picture. Some of them
came out looking different from the descriptions below; the art is what counts.

`python3 light-speed-tycoon/scripts/characters.py` cuts the sheets into the
game's pictures. Each figure is cut out whole and stands in front of its round
badge: hats and hands reach past the circle, and only the bottom follows its
curve. To replace a character, save the new sheet over the old one and run the
script again.

If a new sheet comes back with uneven spacing, lettering or a changed outfit,
ask Gemini: "Same character and style. Keep all six busts the same size, evenly
spaced in a 3 by 2 grid, on a flat #FF00FF background, with no lettering."

## Prompt 1: the group picture

```
Create a character line-up for a cheerful city-building game about a small-town fiber internet company. Show six characters standing side by side, full body, facing the viewer, evenly spaced, all in exactly the same art style.

STYLE: chunky collectible vinyl toy figures, rendered in soft 3D. Oversized heads (about 40% of the height), small sturdy bodies, simple mitten-like hands, large expressive eyes, thick eyebrows. Smooth matte surfaces, rounded edges, very few small details. Warm, soft daylight from the upper left. Playful, friendly and a little funny, like a premium toy-town playset. Strong, simple silhouettes that stay readable when the face is only 60 pixels tall.

COLORS: safety orange #E8553A, butter yellow #F6B93B, deep teal #0E7A6D, light teal #5FCDBF, violet #8B6CFF, warm cream #FFF8EA, dark slate #23303A.

CHARACTERS, left to right:
1. The network engineer: a sharp, energetic woman in her 30s with brown skin and dark curly hair in a puff, wearing a white hard hat, a safety-orange vest with cream reflective stripes over a teal shirt, and a pencil behind one ear. She holds a rolled-up street map. Curious and confident.
2. The accountant: a small, precise older woman with light skin, a silver bob and big round teal glasses, wearing a teal cardigan over a cream blouse. She hugs a chunky calculator with blank keys. Kind, but misses nothing.
3. The banker: a tall, round, dignified man in his 60s with dark brown skin, a neat white moustache and a bald head, wearing a violet three-piece suit, a butter-yellow bow tie and a gold watch chain. He holds one large, plain gold coin. Polite and hard to impress.
4. The crew chief: a big, broad-shouldered, cheerful man in his 40s with tan skin and a thick ginger beard, wearing a butter-yellow hard hat, a butter-yellow work jacket, a tool belt and heavy gloves. He carries a coil of bright teal fiber cable over one shoulder. Dependable and hearty.
5. The customer care lead: a warm, lively young person with East Asian features and short coral-pink hair, wearing a headset with a microphone and a coral hoodie with a small plain heart shape on it. They hold a round smiley-face badge. Caring and quick.
6. The rival cable boss: a slick, thin, theatrical man in his 50s with pale skin, a pointy chin, slicked-back black hair and a curled moustache, wearing a shiny charcoal pinstripe suit, a tie made from thick black coaxial cable, and an acid-green pocket square. He leans on an old rabbit-ear TV set. A comic villain, funny rather than scary.

BACKGROUND: one completely flat, solid magenta color, #FF00FF, edge to edge. No floor, no cast shadows, no gradient, and no magenta or pink light on the characters.

Wide 16:9 image. No text, letters, numbers, logos or watermarks anywhere.
```

## Prompt 2: one character's faces (do this six times)

Attach the group picture first, then paste this with one description from the
list below in place of the line in capitals.

```
Using the attached picture as the exact style and character reference, create an expression sheet for ONE of these characters:

PASTE ONE CHARACTER DESCRIPTION HERE

Keep the same face, hair, clothes, colors, materials and lighting as in the attached picture.

LAYOUT: six busts of this same character (head, shoulders and hands, cut off at the chest) in a neat grid, 3 across and 2 down. Every bust is the same size and centered in its own equal square, with clear empty space all around it, so nothing touches or overlaps. No lines, boxes or borders between them.

EXPRESSIONS:
Top row, left to right: (1) friendly and relaxed, looking at the viewer; (2) explaining something, one hand pointing toward the left side of the picture; (3) delighted, big open smile, one arm up in celebration.
Bottom row, left to right: (4) thinking, hand on chin, eyes looking up; (5) worried, eyebrows raised, biting the lip; (6) alarmed and urgent, eyes wide, both hands up.

Make each expression big and obvious, so it can be recognized when the face is only 60 pixels tall.

BACKGROUND: one completely flat, solid magenta color, #FF00FF, edge to edge. No shadows on the background, no gradient, and no magenta or pink light on the character.

3:2 landscape image, highest resolution available. No text, letters, numbers, logos or watermarks anywhere.
```

### The six descriptions

**engineer**

```
The network engineer: a sharp, energetic woman in her 30s with brown skin and dark curly hair in a puff, white hard hat, safety-orange vest with cream reflective stripes over a teal shirt, pencil behind one ear. Her prop is a rolled-up street map.
```

**accountant**

```
The accountant: a small, precise older woman with light skin, a silver bob, big round teal glasses, and a teal cardigan over a cream blouse. Her prop is a chunky calculator with blank keys.
```

**banker**

```
The banker: a round, dignified man in his 60s with dark brown skin, a neat white moustache, a bald head, a violet three-piece suit, a butter-yellow bow tie and a gold watch chain. His prop is one large, plain gold coin.
```

**crew**

```
The crew chief: a big, broad-shouldered man in his 40s with tan skin, a thick ginger beard, a butter-yellow hard hat, a butter-yellow work jacket and heavy gloves. His prop is a coil of bright teal fiber cable over one shoulder.
```

**care**

```
The customer care lead: a warm, lively young person with East Asian features, short coral-pink hair, a headset with a microphone, and a coral hoodie with a small plain heart shape on it. Their prop is a round smiley-face badge.
```

**rival**

```
The rival cable boss: a slick, thin, theatrical man in his 50s with pale skin, a pointy chin, slicked-back black hair, a curled moustache, a shiny charcoal pinstripe suit, a tie made from thick black coaxial cable, and an acid-green pocket square. A comic villain: make expression 1 smug, 3 a gloating laugh, and 5 sulking in defeat.
```

## Prompt 4: Preston, the investor

A seventh character, after the first six: someone from outside the company who
owns part of it. The owner chose the name and the look (East Coast private
equity, suit and tie). One prompt, one sheet: attach the group picture first
(`characters/cast.webp`). The art is in: `characters/investor.webp`.

```
Use the attached picture as the exact style reference: same soft 3D vinyl toy look, same oversized head and small sturdy body, same matte surfaces, same large expressive eyes, same warm daylight from the upper left. Create an expression sheet for ONE NEW character who belongs in the same cast but looks like none of the six people in the picture.

THE CHARACTER: Preston, the investor. A polished East Coast private equity man in his early 50s with warm tan skin, a square clean-shaven jaw, and thick chestnut-brown hair in a neat side part, silver at the temples. He wears chunky tortoiseshell glasses, a bright navy-blue double-breasted blazer (#24549C) with big gold buttons, a crisp pale-blue shirt, a wide tie with thick navy and cream diagonal stripes, and a folded cream pocket square. His prop is a slim caramel-brown leather portfolio. Confident, courteous and a little impatient: he likes you, but he is always running the numbers. He must look clearly different from the two other men in suits in the picture: no moustache, not bald, no pinstripes, no purple, no black or charcoal suit, and not a villain.

LAYOUT: six busts of this same character (head, shoulders and hands, cut off at the chest) in a neat grid, 3 across and 2 down. Every bust is the same size and centered in its own equal square, with clear empty space all around it, so nothing touches or overlaps. No lines, boxes or borders between them. Same face, hair, glasses and clothes in all six.

EXPRESSIONS:
Top row, left to right: (1) friendly and relaxed, a small confident smile, portfolio tucked under one arm, looking at the viewer; (2) explaining a deal, one hand pointing toward the left side of the picture; (3) delighted, big open smile, one fist up in celebration.
Bottom row, left to right: (4) thinking, hand on chin, eyes looking up, doing sums in his head; (5) worried, eyebrows raised, tugging at his tie; (6) alarmed and urgent, eyes wide, glasses slipping, both hands up.

Make each expression big and obvious, so it can be recognized when the face is only 60 pixels tall.

BACKGROUND: one completely flat, solid magenta color, #FF00FF, edge to edge. No shadows on the background, no gradient, and no magenta or pink light on the character. No pink, magenta or purple anywhere on the character.

3:2 landscape image, highest resolution available. No text, letters, numbers, logos or watermarks anywhere.
```

## Later, if you want more

- **The mayor**, for when a whole neighborhood is lit or the town cheers you on.
- **The permit clerk**, with a giant rubber stamp, for jobs waiting on the city.
- **The town dog**, who trots after the crew truck and wears a tiny hard hat.

## Prompt 3: the buttons

The art is in: `characters/buttons.webp`, cut by the same script.

Objects, not faces: a face in this game means somebody has something to say.
Attach the group picture first, so the style matches.

```
Using the attached picture as the exact style reference (same soft 3D vinyl toy look, same matte surfaces, same warm daylight from the upper left), create a sheet of six toy OBJECTS that will be used as small app buttons. No people and no characters.

LAYOUT: a grid of 3 columns and 2 rows, evenly spaced, one object in the middle of each cell, all the same visual size, none touching or overlapping. In this order:
1. A chunky orange-red price tag with a cream string loop and a plain cream dot. Nothing written on it.
2. A round butter-yellow smiley-face badge with a small orange-red heart overlapping its lower right edge.
3. An orange-red and cream megaphone, pointing up and to the right.
4. A chunky gold trophy cup with two handles on a dark slate base.
5. A small cream bank building with a violet roof and three thick columns, and one large plain gold coin leaning against its front.
6. A glowing butter-yellow light bulb with a dark slate screw base.

RULES: seen from the front and very slightly above. Each object is one simple, bold shape that is easy to recognize when it is only 28 pixels tall: thick parts, rounded corners, almost no small details, strong contrast between its colors.

COLORS: orange-red #E8553A, butter yellow #F6B93B, deep teal #0E7A6D, violet #6547DB, warm cream #FFF8EA, dark slate #23303A. Do not use pink or magenta on any object.

BACKGROUND: one completely flat, solid magenta color, #FF00FF, edge to edge. No floor, no cast shadows, no gradient, and no magenta or pink light on the objects.

Wide 3:2 image, highest resolution. No text, letters, numbers, currency signs, logos or watermarks anywhere.
```
