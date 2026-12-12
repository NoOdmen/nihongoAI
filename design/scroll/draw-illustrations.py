"""Original raster plates for the isolated Scroll prototype (Pillow and NumPy)."""
from math import cos, pi, sin
from pathlib import Path
from random import Random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).with_name("assets")
INK = "#263247"
INDIGO = "#354761"
PEACH = "#e9c2a0"
PAPER = "#f4e3c4"
RED = "#9f3c35"
rng = Random(260118)


def curve(*segments):
    points = [segments[0]]
    for a, b, end in segments[1:]:
        start = points[-1]
        for i in range(1, 21):
            t = i / 20
            u = 1 - t
            points.append(tuple(u**3 * start[j] + 3 * u**2 * t * a[j] + 3 * u * t**2 * b[j] + t**3 * end[j]
                                for j in (0, 1)))
    return points


def shape(draw, points, fill, outline=None, width=2):
    draw.polygon(points, fill=fill)
    if outline:
        draw.line([*points, points[0]], fill=outline, width=width, joint="curve")


def stroke(draw, color, width, *segments):
    draw.line(curve(*segments), fill=color, width=width, joint="curve")


def flower(draw, x, y, size, colors, rotation=0):
    for i in range(5):
        a = i * 2 * pi / 5 + rotation
        cx, cy = x + cos(a) * size * .65, y + sin(a) * size * .65
        radius = size * .49
        draw.ellipse((cx-radius, cy-radius, cx+radius, cy+radius), fill=colors[0], outline=colors[1],
                     width=max(1, round(size / 10)))
    draw.ellipse((x-size*.2, y-size*.2, x+size*.2, y+size*.2), fill=colors[1])


def print_grain(image, strength):
    pixels = np.array(image)
    height, width = pixels.shape[:2]
    random = np.random.default_rng(width + height)
    coarse = random.integers(10, 245, (max(2, height // 7), max(2, width // 7)), dtype=np.uint8)
    coarse = np.asarray(Image.fromarray(coarse).resize((width, height), Image.Resampling.BICUBIC), np.float32)
    grit = random.normal(0, strength, (height, width)) + (coarse - 127) * strength / 115
    pigment = pixels[:, :, :3].astype(np.float32)
    pigment += grit[:, :, None]
    pixels[:, :, :3] = np.clip(pigment, 0, 255).astype(np.uint8)
    return Image.fromarray(pixels)


def paper():
    img = Image.new("RGB", (432, 432), PAPER)
    d = ImageDraw.Draw(img, "RGBA")
    for _ in range(700):
        x, y = rng.randrange(432), rng.randrange(432)
        d.line((x, y, x + rng.randint(-7, 7), y + rng.randint(1, 7)),
               fill=(125, 78, 41, rng.randint(5, 23)), width=1)
    return print_grain(img, 4.1)


def landscape():
    w, h = 1560, 800
    img = Image.new("RGB", (w, h), "#f2dfb6")
    d = ImageDraw.Draw(img, "RGBA")
    for y in range(447):
        d.line((0, y, w, y), fill=(136, 163, 165, int(75 * (1 - y / 447) ** 2)))
    d.ellipse((1142, 65, 1238, 161), fill="#cb6f54")
    for x, y, length in [(134, 165, 295), (910, 168, 266), (1135, 208, 253), (640, 236, 210)]:
        for i in range(4):
            d.rounded_rectangle((x + i*31, y + i*8, x + length - i*18, y + i*8+9), 4, fill=(251, 230, 187, 185))

    masses = [
        ('#9aa7ad', [(0,410),(88,364),(198,382),(318,331),(400,340),(479,301),(532,313),(612,265),
                     (663,279),(729,342),(798,337),(898,384),(974,351),(1079,297),(1150,335),(1281,309),
                     (1434,340),(1560,300)]),
        ('#738b99', [(0,406),(119,391),(188,365),(306,404),(398,376),(525,398),(642,357),(710,372),
                    (794,401),(873,367),(970,398),(1055,368),(1163,399),(1300,357),(1450,363),(1560,346)]),
        ('#617c83', [(0,452),(80,437),(161,428),(274,444),(384,414),(466,436),(542,420),(632,445),
                    (740,408),(832,428),(924,403),(1003,426),(1105,412),(1250,437),(1377,413),(1560,402)]),
    ]
    for color, ridge in masses:
        shape(d, [*ridge, (w, 493), (0, 493)], color)
        d.line(ridge, fill=(55, 74, 90, 75), width=2)
        for left, right in zip(ridge, ridge[1:]):
            for i in range(1, 6):
                x = left[0] + (right[0]-left[0])*i/8
                y = left[1] + (right[1]-left[1])*i/8
                d.line((x, y+6, x-19, y+34), fill=(232, 224, 187, 46), width=2)

    d.rectangle((0, 488, w, h), fill="#819a9d")
    d.rectangle((0, 488, w, 516), fill="#a9b5ac")
    for i in range(405):
        x, y = rng.randrange(w), rng.randrange(501, h)
        length = rng.randrange(5, 66) * (y-450) / 190
        color = rng.choice([(45, 80, 107, 62), (232, 224, 182, 134), (248, 233, 201, 140), (55, 92, 113, 90)])
        d.line((x, y, x+length, y), fill=color, width=rng.choice([1, 2, 3]))
    for x in range(22, 1150, 37):
        roof = rng.randint(457, 480)
        fill = rng.choice(["#a57d54", "#d0ad75", "#d9bf92", "#e7d0ac"])
        d.rectangle((x, roof, x+24, 489), fill=fill, outline="#4b5255", width=1)
        shape(d, [(x-5,roof+2),(x+8,roof-8),(x+27,roof-4),(x+36,roof+2)], "#3d4d62")
        for r in range(x+4, x+23, 8):
            d.line((r, roof+6, r, 483), fill="#696252", width=2)

    # Pagoda on the opposite bank.
    px = 685
    d.line((px, 342, px, 389), fill=INK, width=3)
    for yy, half in [(382, 18), (404, 28), (430, 36), (455, 44)]:
        d.rectangle((px-half+9, yy, px+half-9, yy+26), fill="#92775b", outline=INK, width=2)
        shape(d, curve((px-half-11,yy+2), ((px-13,yy+4),(px-17,yy-9),(px,yy-12)),
                       ((px+17,yy-9),(px+13,yy+4),(px+half+11,yy+2)),
                       ((px+13,yy+10),(px-16,yy+10),(px-half-11,yy+2))), INDIGO, INK)
        d.line((px-half+10, yy+13, px+half-10, yy+13), fill="#c1a17f", width=2)

    # Ferry and its quiet reflection.
    stroke(d, "#526674", 4, (455,647), ((523,657),(650,645),(713,632)))
    shape(d, [(468,614),(701,609),(672,630),(510,638)], "#a07b4f", INK, 3)
    shape(d, [(481,611),(693,608),(661,599),(505,602)], "#dbbe88", INK)
    for x in (506, 551, 639, 680):
        d.line((x, 608, x, 566), fill=INK, width=4)
    shape(d, [(478,567),(537,546),(629,544),(704,568),(626,574),(501,574)], "#ceb181", INK, 3)
    for x in (528, 572, 620, 648):
        d.ellipse((x, 576, x+10, 586), fill=INK)
        d.rounded_rectangle((x-3, 585, x+14, 607), 4, fill="#445f72")

    # Buildings at the near shore, with ink contours and staggered roof tiles.
    shape(d, [(1020,659),(1075,584),(1560,520),(1560,776),(1158,781)], "#baa07d", INK, 3)
    for y in range(614, 790, 26):
        slope = (y-607) * .52
        for x in range(1030 + int(slope), 1560, 52):
            shape(d, [(x,y),(x+47,y-6),(x+48,y+19),(x+3,y+25)], rng.choice(["#c9ac82","#b49a7c","#d2b88e","#aa8d6a"]),
                  "#71675b", 1)
    shape(d, [(1128,338),(1497,248),(1560,260),(1560,608),(1133,685)], "#ad7958", INK, 5)
    shape(d, [(1162,363),(1481,285),(1560,286),(1560,582),(1162,647)], "#f1cea1", "#584437", 3)
    for x in range(1176, 1595, 55):
        top = 369 - int((x-1176)*.22)
        bottom = 648 - int((x-1176)*.15)
        d.line((x, top, x, bottom), fill="#5b4841", width=8)
        d.line((x+10, top+1, x+10, bottom), fill="#c69970", width=2)
    for y in (392, 443, 501, 561, 611):
        d.line((1161,y,1560,y-76), fill="#5b4841", width=6)
    d.rectangle((1385, 391, 1530, 502), fill="#d9a577", outline="#51463c", width=5)
    d.line((1456,394,1456,503), fill="#765746", width=4)

    def roof(points, start, end, dr):
        shape(d, points, "#334259", INK, 5)
        for i in range(30):
            t = i / 30
            x = start[0]+(end[0]-start[0])*t
            y = start[1]+(end[1]-start[1])*t
            stroke(d, "#657688", 2, (x, y), ((x+dr*.6,y+14),(x+dr*.8,y+30),(x+dr,y+38)))
        d.line(points[:4], fill="#b68e64", width=5)

    roof([(1063,387),(1240,349),(1468,286),(1560,250),(1560,181),(1496,206),(1282,265),(1125,286)],
         (1139,292), (1546,202), -46)
    roof([(1144,511),(1292,471),(1491,417),(1560,390),(1560,350),(1460,384),(1289,426),(1195,447)],
         (1201,449), (1524,371), -37)
    for x,y in [(1245,500),(1310,487)]:
        d.line((x,y,x,y+18), fill=INK, width=3)
        d.rounded_rectangle((x-20,y+18,x+20,y+72), 15, fill="#dfb578", outline="#865241", width=3)
        for yy in range(y+27, y+70, 8):
            d.line((x-16,yy,x+16,yy), fill=(167,94,58,150), width=1)
        flower(d, x, y+44, 9, (RED,"#d69d68"), .4)
    shape(d, [(1434,507),(1520,487),(1520,564),(1435,580)], INDIGO, INK)
    d.arc((1457, 515, 1496, 556), 0, 180, fill=PAPER, width=3)
    d.arc((1486, 525, 1508, 547), 275, 85, fill=PAPER, width=3)
    d.line((1455,556,1499,550), fill=PAPER, width=2)

    # Swaying cherry bough, distinct from the composition reference.
    branches = [
        ((-25,250), ((58,132),(213,162),(388,56)), 22),
        ((54,177), ((112,106),(131,67),(159,3)), 11),
        ((129,154), ((216,94),(268,130),(333,111)), 8),
        ((230,135), ((269,153),(318,163),(380,145)), 6),
        ((315,93), ((358,90),(400,49),(497,30)), 5),
    ]
    for start, segment, width in branches:
        stroke(d, "#533c35", width, start, segment)
        for x, y in curve(start, segment)[::3]:
            for _ in range(4):
                flower(d, x+rng.gauss(0,22), y+rng.gauss(0,16), rng.uniform(4.5, 13.5),
                       (rng.choice(["#e9ad99", "#e7a38f", "#f0bfab", "#f5cdb1"]), "#a35551"), rng.random())
    for _ in range(36):
        x, y = rng.uniform(34, 468), rng.uniform(148, 343)
        shape(d, [(x-2,y),(x+4,y-5),(x+8,y-5),(x+5,y+2)], (192, 106, 95, 137))
    return print_grain(img, 3.8)


def portrait():
    img = Image.new("RGBA", (580, 760))
    d = ImageDraw.Draw(img)
    black, hair_light, skin, blush = "#29313d", "#42444b", "#edbc97", "#ce9278"
    face = curve((217,220), ((211,156),(256,118),(327,118)), ((390,119),(427,169),(423,230)),
                 ((421,277),(409,319),(371,349)), ((337,377),(307,376),(284,359)),
                 ((248,344),(225,323),(219,287)), ((213,256),(208,237),(217,220)))
    # Silhouette and far side of the hair.
    shape(d, curve((105,390), ((118,341),(103,278),(110,222)), ((123,90),(205,39),(298,43)),
                   ((377,42),(438,86),(451,165)), ((472,251),(421,320),(454,374)),
                   ((404,463),(188,485),(105,390))), black, INK, 5)
    shape(d, curve((16,757), ((21,658),(37,546),(100,494)), ((166,447),(198,438),(268,431)),
                   ((314,428),(395,454),(446,510)), ((498,561),(530,667),(550,757))),
          INDIGO, "#222b40", 7)
    for off in range(0, 128, 16):
        stroke(d, "#536076", 2, (34+off,733), ((54+off,661),(73+off,544),(151+off,510)))
    for x, y, r in [(101,582,16),(176,558,12),(232,611,18),(136,691,15),(325,654,14),(366,559,14),(398,713,16)]:
        stroke(d, "#a89f97", 2, (x-36,y+47), ((x-15,y+53),(x-25,y+3),(x,y)))
        flower(d, x, y, r, ("#e4c69d", "#a7846f"), .7)
        flower(d, x-17, y+43, r*.47, ("#ebccaa", "#ad8d7c"), .3)
    shape(d, curve((240,302), ((245,350),(234,391),(202,422)), ((244,464),(320,468),(354,416)),
                   ((315,390),(330,354),(347,331))), skin, INK, 4)
    shape(d, face, skin, INK, 4)
    shape(d, curve((220,230), ((216,291),(242,331),(290,353)), ((262,310),(255,262),(262,222)),
                   ((246,225),(227,221),(220,230))), blush)
    d.ellipse((373, 274, 407, 287), fill="#d99175")
    d.ellipse((258, 270, 288, 280), fill="#d99175")
    stroke(d, "#885743", 3, (366,242), ((372,258),(369,275),(382,279)))
    stroke(d, "#b0745c", 2, (382,279), ((380,285),(373,287),(365,288)))
    stroke(d, "#7d453e", 3, (337,315), ((350,322),(367,323),(379,313)))
    stroke(d, "#d28c75", 2, (349,329), ((357,331),(367,328),(371,326)))
    # Eyes and brows.
    for x, y, size in [(287,231,1), (376,232,.88)]:
        end = x+int(37*size)
        eyelid = curve((x,y+9), ((x+8,y-2),(end-9,y-4),(end,y+4)),
                       ((end-9,y+13),(x+11,y+17),(x,y+9)))
        shape(d, eyelid, "#f5dfc5", "#573d3a", 2)
        d.ellipse((x+17,y+1,x+30,y+14), fill="#594339")
        d.ellipse((x+20,y+3,x+28,y+12), fill="#302b30")
        d.ellipse((x+21,y+3,x+24,y+6), fill="#fff1d2")
        stroke(d, INK, 3, (x-4,y+11), ((x+9,y-1),(end-7,y-5),(end+2,y+5)))
        stroke(d, "#48373a", 4, (x-3,y-12), ((x+7,y-20),(end-13,y-23),(end,y-12)))
    # Bangs with ink hatching, in front of the face.
    shape(d, curve((142,302), ((120,206),(139,108),(219,67)), ((305,28),(386,54),(424,133)),
                   ((439,153),(446,186),(438,229)), ((415,215),(411,189),(403,169)),
                   ((373,194),(349,198),(304,192)), ((288,199),(283,208),(272,212)),
                   ((269,203),(270,196),(270,187)), ((244,209),(239,234),(230,269)),
                   ((231,305),(251,339),(239,357)), ((200,332),(167,349),(142,302))), black, "#202735", 4)
    for i in range(9):
        x = i * 13
        stroke(d, hair_light, 2, (160+x,278-i*9), ((146+x,201-i*8),(176+x,119),(236+x,88)))
    for i in range(5):
        stroke(d, "#616069", 1, (214+i*15,117-i*5), ((240+i*15,80),(290+i*11,76),(315+i*11,100)))
    # Red scarf and two silk turns.
    shape(d, curve((119,402), ((155,389),(209,370),(247,372)), ((306,396),(346,403),(380,411)),
                   ((417,438),(388,466),(334,489)), ((282,509),(225,494),(178,489)),
                   ((135,510),(95,548),(64,540)), ((51,491),(93,432),(119,402))), RED, "#4d3339", 5)
    for dy in (0, 16, 29):
        stroke(d, "#b65b4e", 3, (97+dy,443), ((191+dy,402),(232,431+dy),(352,451+dy)))
    shape(d, curve((70,481), ((105,469),(135,470),(181,475)), ((141,518),(86,586),(50,633)),
                   ((37,612),(30,585),(43,555)), ((53,537),(46,498),(70,481))), "#8e3934", "#532f35", 3)
    # Hand and chipped tea cup.
    shape(d, curve((360,630), ((372,609),(397,597),(419,600)), ((439,597),(449,582),(467,587)),
                   ((476,599),(478,626),(467,647)), ((442,670),(395,680),(367,674))), skin, INK, 4)
    shape(d, curve((419,562), ((433,547),(479,547),(503,561)), ((501,592),(497,618),(486,636)),
                   ((462,647),(439,637),(429,625)), ((425,607),(419,584),(419,562))),
          "#e2d0aa", INK, 4)
    d.ellipse((419,550,504,576), fill="#ecd7ad", outline=INK, width=3)
    d.ellipse((429,557,495,570), fill="#9b7450")
    stroke(d, "#dfc391", 5, (470,546), ((487,522),(449,526),(467,493)))
    flower(d, 465, 606, 13, (RED, "#e5ba90"), .1)
    return print_grain(img, 3.2)


def waves():
    img = Image.new("RGBA", (640, 164))
    d = ImageDraw.Draw(img)
    for row in range(3):
        y = 33 + row*39
        for x in range(-148 + row%2*56, 785, 112):
            for radius in range(8, 64, 10):
                d.arc((x-radius, y-radius, x+radius, y+radius), 182, 358, fill="#33465f", width=4)
    return print_grain(img, 4.0)


def navigation():
    img = Image.new("RGBA", (256, 64))
    d = ImageDraw.Draw(img)
    d.line([(10,49),(10,20),(26,16),(40,22),(55,17),(55,45),(40,50),(26,45),(10,49)], fill=INK, width=3, joint="curve")
    d.line([(26,16),(26,45)], fill=INK, width=3)
    d.line([(40,22),(40,50)], fill=INK, width=3)
    d.ellipse((29,27,38,36), fill=RED)
    d.line([(74,27),(96,15),(119,27),(96,39),(74,27)], fill=INK, width=3, joint="curve")
    stroke(d, INK, 3, (82,33), ((82,46),(106,49),(111,40)))
    d.line((111,32,111,42), fill=INK, width=3)
    d.line((118,28,118,46), fill=INK, width=3)
    d.ellipse((151,14,169,33), outline=INK, width=3)
    d.line(curve((139,49), ((139,36),(148,31),(154,35)), ((158,40),(163,39),(167,35)), ((177,32),(181,41),(181,49))),
           fill=INK, width=3)
    d.line((139,49,181,49), fill=INK, width=3)
    for x in (205,224,243):
        d.ellipse((x-4,28,x+4,36), fill=INK)
    return img


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    for filename, image in (("washi", paper()), ("riverside", landscape()), ("guide", portrait()),
                            ("waves", waves()), ("navigation", navigation())):
        image.save(OUT / (filename + ".webp"), quality=88, method=5)
