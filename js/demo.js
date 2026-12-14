// A two-layer coastal print. Both versions use the same drawing coordinates
// and paper texture, then take different crops to simulate a shifted result.
(function (root) {
  'use strict';

  function create() {
    const w = 1600, h = 1000, dx = 26, dy = 12;
    const page = document.createElement('canvas');
    page.width = w + dx;
    page.height = h + dy;
    const c = page.getContext('2d', { alpha: false, willReadFrequently: true });
    c.translate(dx, dy);

    let seed = 3151;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const ink = '#0c2834', dark = '#133d50', pale = '#fff4cb', gold = '#ffb845';
    function fill(color, d) {
      c.fillStyle = color;
      c.fill(new Path2D(d));
    }
    function stroke(color, width, d) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke(new Path2D(d));
    }
    function shape(color, ...coords) {
      c.fillStyle = color;
      c.beginPath();
      for (let i = 0; i < coords.length; i += 2) c.lineTo(coords[i], coords[i + 1]);
      c.fill();
    }
    function rect(color, x, y, width, height) {
      c.fillStyle = color;
      c.fillRect(x, y, width, height);
    }
    function oval(color, x, y, rx, ry = rx) {
      c.beginPath();
      c.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
      c.fillStyle = color;
      c.fill();
    }
    function gradient(y1, y2, ...colors) {
      const g = c.createLinearGradient(0, y1, 0, y2);
      colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
      return g;
    }
    function haze(x, y, radius, a, b) {
      const g = c.createRadialGradient(x, y, 0, x, y, radius);
      g.addColorStop(0, a);
      g.addColorStop(1, b);
      oval(g, x, y, radius);
    }
    function place(x, y, s, draw) {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      draw();
      c.restore();
    }

    function sky() {
      rect(gradient(-12, 598, '#09648a', '#1b92ab', '#6bbabb', '#f3c59e', '#ff9767'), -26, -12, 1626, 626);
      haze(393, 431, 612, '#ffbd5ee6', '#ffd18a00');
      // Narrow, wind-stretched cirrus.
      fill('#e2e4c3aa', 'M-30 152 Q58 129 83 135 Q130 119 158 123 Q189 102 269 110 Q341 84 509 89 Q389 94 340 107 Q273 127 187 129 L208 133 Q133 133 70 149 L-30 164');
      fill('#f8e8c4a1', 'M227 155 Q334 124 448 125 L367 134 L405 136Z M1082 98 Q1246 58 1421 61 L1314 72 Q1282 86 1197 91 L1237 81Z');
      fill('#efe3c7b3', 'M1049 179 Q1154 145 1247 149 L1218 145 Q1335 122 1485 128 L1318 146 Q1261 164 1111 171Z');
      fill('#ffeec6af', 'M1382 172 Q1477 141 1610 146 L1610 180 L1579 171 L1430 184 L1499 166Z');
      fill('#ffe3ad', 'M-34 242 Q58 239 98 210 Q163 200 186 204 C227 176 304 211 343 179 Q324 207 288 207 L374 211 Q252 219 224 228 Q98 226 -34 258Z');
      fill('#f9b17d', 'M-32 254 L89 223 Q147 211 210 217 L184 220 L224 228 Q96 226 -32 258Z');
      // Sun and broad luminous atmosphere.
      haze(393, 430, 288, '#ffdc75fa', '#ffdd7500');
      oval('#ffdd79', 393, 430, 144);
      oval(gradient(288, 558, '#fff8ca', '#fff09a', '#ffcc53'), 393, 430, 139);
      fill('#ffe1a5', 'M-35 311 Q40 282 103 293 Q125 274 158 283 Q228 246 322 274 Q278 271 246 285 Q189 297 173 303 L198 309 Q90 319 -35 335 Z');
      fill('#ff9d6a', 'M-30 329 Q24 286 96 301 Q160 271 221 278 L173 295 L230 295 Q174 308 143 308 L205 313 L63 345 L-30 347');
      fill('#ffd992', 'M685 347 Q777 326 857 326 Q883 310 951 315 Q1037 293 1098 299 Q1202 235 1274 250 Q1328 224 1394 234 Q1503 197 1620 205 V292 L1471 281 Q1339 310 1255 289 L1120 319 L958 335Z');
      fill('#fc9c69', 'M883 336 L999 315 Q1024 304 1137 293 Q1222 243 1299 256 Q1351 227 1423 240 Q1524 215 1610 221 L1610 274 Q1480 272 1467 285 Q1355 309 1267 291 L1317 276 Q1245 290 1209 288 L1061 328Z');
      fill('#e97960', 'M1143 311 Q1292 264 1392 272 Q1451 251 1610 247 V291 L1532 285 L1381 311 L1451 288 L1339 309Z');
      fill('#fece88', 'M982 258 Q1124 223 1137 240 Q1196 229 1243 229 L1191 237 L1174 245 L1087 247Z M507 328 Q550 314 641 319 Q704 304 749 305 L710 312 L743 316Z');
      fill('#ffbc71', 'M-30 383 Q63 352 82 361 Q119 324 232 338 L205 343 Q262 343 286 357 L378 366 L182 369 L198 374Z');
      fill('#ed7c5c', 'M-30 386 Q43 359 103 363 Q105 340 185 345 L172 352 L275 359 L207 365 L256 372 L-30 413Z');
      fill('#ffcf73', 'M441 413 Q513 389 604 389 L646 374 L730 377 L715 384 L801 384 L757 400Z M-20 451 L221 419 L355 422 L275 433 L293 438Z');
      fill('#f98d56', 'M467 434 L682 394 L634 396 L794 362 L1152 348 L1109 362 L1239 353 L1212 375 L1550 315 L1620 321 L1620 426 L1211 390 L968 441 L927 418 L769 447 L701 430Z');
      fill('#ffbe69', 'M-30 491 L272 456 L335 465 L241 485Z M539 456 L791 429 L734 450Z M1039 323 L1225 311 L1202 321Z');
      fill('#f58651', 'M274 489 L532 458 L625 461 L476 475 L521 477 L352 493 L422 479Z');
      fill('#ffdd8a', 'M328 524 L534 486 L613 488 L456 514Z M76 413 L225 396 L291 404Z');
    }

    function birds() {
      for (const [x,y,s,a] of [[612,210,1.12,-.22],[501,240,.64,.25],[565,272,.52,.06],
        [667,164,.55,.16],[1107,225,.55,-.28],[1152,206,.32,.05],[253,388,.37,-.15]]) {
        place(x, y, s, () => {
          c.rotate(a);
          fill(ink,'M-40 -12 Q-21 -17 1 -2 Q18 -19 39 -14 Q11 -11 4 6 L-5 7 L-2 3 Q-16 -10 -40 -12');
        });
      }
    }

    // Successively darker headlands fade into the sea mist.
    function mountains() {
      function ridge(color, points, rough) {
        c.fillStyle = color;
        c.beginPath();
        c.moveTo(points[0], 612);
        for (let i = 2; i < points.length; i += 2) {
          const x0 = points[i-2], y0 = points[i-1];
          const x1 = points[i], y1 = points[i+1];
          for (let x = x0; x < x1; x += 4) {
            c.lineTo(x, y0 + (y1-y0)*(x-x0)/(x1-x0) + (rand()-.5)*rough);
          }
        }
        c.lineTo(points[points.length-2],612);
        c.fill();
      }
      ridge('#ca7867',[-30,437,46,420,192,475,255,474,377,540,416,555,513,505,553,507,704,443,774,470,998,410,1072,461,1243,385,1346,406,1560,306,1610,301],3);
      ridge('#925e60',[-30,387,37,411,70,454,108,454,198,497,235,492,299,534,328,540,365,578,436,566,505,547,546,524,630,496,676,461,693,463,733,425,809,431,865,408,1003,442,1086,474,1125,453,1187,462,1305,422,1346,439,1620,340],5);
      ridge('#5d5863',[-30,425,29,438,93,484,136,483,188,512,202,504,251,532,301,550,337,584,401,604,453,596,553,566,656,488,713,473,775,513,871,474,992,492,1049,465,1099,467,1216,492,1341,453,1432,390,1530,411,1610,385],5);
      ridge('#375368',[-30,474,43,496,115,531,193,540,242,568,264,572,314,597,448,616,528,581,562,581,623,534,675,527,732,491,782,477,897,522,967,498,1016,518,1105,494,1150,500,1179,523,1282,490,1614,454],7);
      ridge('#23485a',[-30,493,45,533,89,538,151,579,218,591,242,604,501,618,560,596,615,579,679,550,774,536,870,561,943,511,1055,545,1118,547,1194,520,1229,510,1288,516,1610,376],8);
      fill('#f9af75ad','M-30 569 L70 576 L37 580 L240 595 L-30 593Z M497 567 L679 560 L614 564Z M870 574 L1171 552 L1108 565Z');
    }

    function sea() {
      rect(gradient(604,1000,'#ea9f79','#699594','#278493','#11627f','#143f54'),-30,604,1640,400);
      const reflection=c.createLinearGradient(164,0,614,0);
      reflection.addColorStop(0,'#ffb55800');
      reflection.addColorStop(.36,'#ffb55860');
      reflection.addColorStop(.5,'#ffde878f');
      reflection.addColorStop(.64,'#ffb55860');
      reflection.addColorStop(1,'#ffb55800');
      rect(reflection,163,604,453,400);
      for (let i = 0; i < 1750; i++) {
        const t = rand(), y = 605 + t*t*396;
        const x = rand()*970-70, len = (5+rand()*85)*(.5+t*t);
        const warm = Math.abs(x-385) < 55+rand()*(60+134*t*t);
        const shade = warm ? ['#ffd38a','#ffb855','#ffebe0','#fff0a7'] : ['#2f5d6e','#164865','#8bbfb0','#ffcf96'];
        const color = shade[Math.floor(rand()*4)];
        c.globalAlpha = warm ? .42+rand()*.55 : .1+rand()*.49;
        shape(color, x-len*.45, y, x+len*.18, y-rand()*(1+4*t*t), x+len*.55, y, x, y+rand()*(1+3*t*t));
      }
      c.globalAlpha = 1;
      for (let i = 0; i < 125; i++) {
        const y = 604+rand()*265, x = 397+(rand()-.5)*(y-498);
        const len = 4+rand()*44;
        shape('#fff9c4', x-len/2, y, x, y-1.8, x+len/2, y, x, y+2);
      }
      fill('#173f50', 'M-30 541 L60 558 L88 579 L122 590 L133 600 L183 605 L189 613 L241 616 L260 623 L-30 626Z M-30 633 L130 631 L112 642 L32 640Z');
      fill('#28526a','M-20 652 L52 656 L76 663 L124 667 L62 670 L-30 683Z');
      fill('#ffdc90','M-2 649 L239 639 L121 647Z M171 633 L288 625 L252 631Z');
      for (const [x,y,s] of [[206,755,1],[540,667,.54]]) {
        place(x,y,s,()=>{
          fill(ink, 'M-32 -7 H34 L23 2 H-21Z');
          rect(ink,-2,-84,2,78);
          fill(pale,'M-5 -78 C-17 -43 -18 -38 -35 -16 L-5 -13Z M1 -67 L30 -16 L2 -12Z');
          fill('#e58c4c','M-6 -78 L-5 -13 L-16 -15Z M1 -67 L8 -15 L1 -12Z');
          shape('#ed6b35',-2,-82,-21,-78,-2,-72);
          for (let i=0;i<12;i++) rect(i%3?'#fff2c090':'#2b4957a0', -20+rand()*24, 5+i*3, 8+rand()*28, 2);
        });
      }
    }

    function pine(x,y,height,color,light) {
      place(x,y,height/300,()=>{
        shape(color,-5,0,-.8,-300,4,0);
        for (let n=0;n<34;n++) {
          const t=(n+2)/36, top=-300+242*t;
          for (const side of [-1,1]) {
            const width=(3+t*48)*(.55+rand()*.75)*side;
            const end=top+6+t*(14+rand()*20);
            shape(color,0,top-18, .24*width,top-7, width*.34,top-9, width*.5,top+5,
              width*.58,top, width*.65,top+6, width,end-6, width*.83,end-6, width*1.14,end+3,
              width*.76,end+1,width*.92,end+7, width*.51,end+1, width*.6,end+8, 0,end-5);
            if (side<0 && rand()>.6) shape(light,width,end-6,width*.55,end-11,width*.37,end-14,width*.49,end-8);
          }
        }
      });
    }

    function cliff() {
      for (let i=0; i<72; i++) {
        const x = 945+rand()*700;
        pine(x,686,60+rand()*80+(x-940)*.18,'#184959','#39716a');
      }
      for (const [x,y,s] of [[1544,646,441],[1599,610,470],[1397,625,291],[1309,666,244],
        [1470,594,328],[1213,667,200],[1038,671,151],[1005,696,179]]) {
        pine(x,y,s,ink,'#326358');
      }
      fill('#1a433f','M652 744 Q790 690 950 702 L1060 649 L1239 637 Q1314 522 1630 526 L1630 927Z');
      fill(gradient(696,1000,'#25545c','#173a46','#0b2835'),'M157 1010 L226 977 L296 955 L337 912 L448 896 L481 858 L544 843 L576 780 L612 769 L626 748 L758 714 L904 722 L1192 651 L1610 593 V1010Z');
      // Faceted granite with fractured edges.
      const rockColors = ['#c17b51','#84594a','#635453','#385259','#243f4d','#112e40'];
      for (let y=993; y>742; y-=43) {
        const start=655-(y-740)*1.45;
        for (let x=start+rand()*35; x<1110; x+=23+rand()*69) {
          const q=rand()*64+20, v=rand()*21, p=rand()*52+27;
          const pick=Math.floor(rand()*4);
          shape(rockColors[pick+2],x-q*.55,y+p,x,y+v,x+q*.6,y,x+q,y+13,x+q*.83,y+p*.8,x+q*.38,y+p);
          shape(rockColors[pick],x-q*.45,y+p*.88,x,y+v,x+q*.62,y,x+q*.18,y+p*.32,x+q*.08,y+p*.6);
          shape(rockColors[pick+1],x+q*.18,y+p*.32,x+q*.61,y,x+q,y+13,x+q*.34,y+18,x+q*.03,y+p*.68);
        }
      }
      fill('#f0b04c','M532 821 L598 753 L647 735 L683 714 L769 709 L909 705 L1174 662 L1388 609 L1601 563 V754 L930 816 L830 775 L677 781 L620 808Z');
      fill('#968742','M557 817 L628 763 L753 731 L990 740 L1219 679 L1369 633 Q1444 626 1604 574 V1010 H856 L924 896 L764 823 L712 782Z');
      fill('#515f36','M668 799 L769 742 L1000 773 L1257 682 L1347 667 L1604 584 V1010 H900 L902 887 L753 833 L845 825Z');
      fill('#284a3d','M1122 714 L1256 678 L1374 668 L1513 618 L1604 625 L1604 920 L1301 861 L1064 780Z');
    }

    function cottage(){
      rect('#eab16a',929,635,274,70);
      shape('#335366',1097,636,1156,565,1228,634,1228,703,1097,703);
      rect('#223e4b',929,693,300,13);
      shape('#e65831',916,638,959,562,1159,562,1095,638);
      shape('#ab392b',921,634,959,570,1147,570,1096,639);
      for(let i=0;i<18;i++)shape('#d45b35',922+i*10,632,960+i*10,574,963+i*10,574,925+i*10,632);
      fill(ink,'M907 632 H1092 L1157 557 L1238 636 H1224 L1156 574 L1099 644 H907Z');
      fill('#ffe39f','M943 565 H1148 L1141 572 H941Z M915 631 H1092 L1149 565 L1158 564 L1097 637 H915Z');
      rect('#ffe0a4',994,538,25,61);
      rect('#335368',1008,538,11,61);rect(ink,991,534,33,9);
      for(const [x,y] of [[977,657],[1020,657],[1061,657],[1122,651],[1184,651],[1152,609]]) {
        rect(ink,x-4,y-4,23,32);
        rect(x<1097?'#507e80':'#ffc66a',x,y,15,22);
        rect(ink,x+6,y,2,22);rect(ink,x,y+11,15,2);
        rect('#ffe399',x-3,y+23,21,3);
      }
      rect(ink,1150,658,20,37);
      rect('#d39452',1153,661,14,14);
    }

    function lighthouse(changed) {
      const bands = changed ? ['#ff9247','#ee4428','#c72c22','#98272b','#752330']
        : ['#487492','#194c76','#123a68','#122c4f','#102743'];
      const tower = 'M768 236 Q755 418 700 710 Q815 722 961 710 Q907 423 892 236Z';
      c.save();
      c.clip(new Path2D(tower));
      function paint(palette) {
        rect(palette[1],689,220,295,510);
        fill(palette[0],'M680 235 H802 L753 739 H672Z');
        fill(palette[2],'M849 232 L872 740 H995 V232Z');
        fill(palette[3],'M864 229 L912 741 H982 V229Z');
        fill(palette[4],'M882 227 L942 740 H979 V227Z');
      }
      paint(['#fff2c4','#ffdfa0','#c3b8a2','#8a9b9c','#617986']);
      c.save();
      c.clip(new Path2D('M658 313 Q822 284 990 313 V412 Q822 384 658 412Z M658 487 Q832 470 990 487 V586 Q832 572 658 586Z'));
      paint(bands);
      c.restore();
      fill('#10254268','M740 225 L757 256 L816 271 L920 348 L920 222Z');
      // Offset masonry courses.
      for (let i=0;i<215;i++) {
        const x=707+rand()*262, y=258+Math.floor(rand()*30)*15;
        rect(rand()>.5?'#fff4bc25':'#15385619',x,y,8+rand()*24,1+rand()*4);
      }
      c.restore();
      for(const y of [332,502]) {
        rect('#3d2937',801,y-6,33,57);
        rect('#482934',798,y+44,41,9);
        rect('#f1d4a0',805,y-2,25,46);
        rect(ink,810,y,20,44);rect('#5f9697',811,y+4,15,19);
        rect(ink,817,y,2,40);
        shape('#1c2d404d',839,y+53,911,y+87,904,y+57,833,y+39);
      }
      fill('#cb9e68','M707 670 Q838 666 953 670 L960 711 H698Z');
      shape('#416071',867,668,956,669,963,712,871,712);
      fill('#273e4b','M694 711 Q839 705 967 711 L969 731 H688Z');
      fill('#ffe6aa','M785 704 V635 C785 598 844 598 844 635 V704Z');
      fill(ink,'M790 706 V637 C790 607 838 607 838 637 V706Z');
      rect('#264758',798,639,36,67);
      rect('#e2aa65',800,640,32,13);rect(ink,814,640,3,13);
      rect('#a5b2a6',778,703,75,7);rect('#ffe8b9',772,709,83,6);rect('#e09a51',764,716,98,6);
      // Gallery, counterforts and wrought iron railings.
      fill(dark,'M731 207 Q820 183 929 207 L918 225 Q834 207 740 225Z');
      fill(ink,'M741 223 Q820 207 917 223 L891 246 Q831 230 769 246Z');
      fill('#315465','M756 226 Q793 212 855 219 L845 230 L768 237Z');
      for(let x=751;x<913;x+=24) {
        const delta=(x-830)/7;
        shape(ink,x,219,x+10,218,x+8-delta,251,x-delta,250);
      }
      // Lantern frame, glowing Fresnel optic and dome.
      rect(ink,770,132,120,75);
      rect(gradient(139,199,'#ee7132','#ffca4d','#db552d'),776,136,108,63);
      rect('#7d4343',870,136,14,64);
      haze(821,169,56,'#fff8b7ff','#fff78b00');
      oval('#ffe581',821,168,22,29);
      oval('#fffddd',821,168,15,26);
      for(const x of [777,793,849,865,880]) rect(ink,x,134,5,70);
      for(let i=0;i<4;i++) rect('#fa9f3890',802,148+i*12,41,2);
      rect(ink,765,195,130,12);
      fill(ink,'M752 139 Q828 126 906 139 V125 Q825 112 752 125Z');
      fill(bands[1],'M758 126 C772 90 794 89 831 71 C865 87 887 94 902 126 Q829 115 758 126Z');
      fill(bands[0],'M758 126 Q771 96 829 73 Q793 97 787 122Z');
      fill(bands[3],'M835 76 Q892 99 902 126 L865 122 Q857 93 835 76');
      fill(ink,'M751 125 Q832 114 908 125 L904 132 Q833 121 753 132Z');
      rect(ink,827,37,5,46);oval(ink,830,64,8);oval(ink,830,38,4);
      stroke('#ffc569',3,'M752 128 Q793 121 832 123 M733 211 Q763 203 804 203');
      for(let i=0;i<=15;i++){
        const x=730+13.3*i,offset=(x-830)**2/1100;
        rect(ink,x,160+offset,3.5,42);
      }
      stroke(ink,5,'M729 169 Q827 149 932 169 M729 189 Q827 169 932 189 M729 208 Q827 188 932 208');
      stroke('#ffd585',1.5,'M730 166 Q763 160 799 159');
    }

    function foreground(){
      fill('#edb05a','M778 722 Q895 718 948 748 T1145 793 L1354 1019 H1131 L1093 862 C958 828 951 791 904 764 Q849 729 778 727Z');
      fill('#b57c47','M926 748 Q987 766 1147 791 L1291 904 Q1061 797 1007 801Z');
      // Coastal fencing.
      for (let i=0;i<6;i++) {
        const x=1248+i*57, y=681-i*14;
        shape(ink,x,y,x-4,y-49,x+5,y-49,x+10,y);
        if(i!==5)stroke(ink,4,'M'+x+' '+(y-36)+' l58 -14 M'+x+' '+(y-16)+' l58 -14');
      }
      fill('#163b39','M705 899 Q956 807 1122 830 Q1226 726 1398 716 L1604 647 V1010 H709Z');
      fill(ink,'M-30 923 L23 899 L143 949 L236 941 L389 1008 L533 972 L664 938 L837 877 L950 907 L1065 936 L1211 831 L1417 796 L1554 714 L1610 722 V1010 H-30Z');
      const grass = (x,y,s) => {
        const shades=['#246253','#49713f','#79833d','#224b40','#0e3333'];
        for(let i=0;i<130;i++) {
          const u=rand()*2-1, a=x+u*s*92, b=y+s*(u*u*32-rand()*51);
          const t=s*(rand()*32+8);
          shape(shades[Math.floor(rand()*5)],a,b+28*s,a-t*.72,b-t*.5,a,b,a+rand()*18*s,b-t,a+s*7,b+13*s);
          if(rand()<.14) {
            oval(rand()<.5?'#f37829':'#ffba32',a,b-t*.61,s*(2+rand()*3));
          }
        }
      };
      for(const p of [[661,762,.64],[1007,729,.55],[1241,683,.6],[1583,648,1],[1498,760,1.2],
        [1310,798,.9],[1572,840,1.3],[1241,883,1.4],[1444,959,1.5],[1126,1005,1.3],
        [833,928,.91],[695,989,1.15],[539,1030,1.2],[170,1005,.9],[9,935,1.12],
        [1167,745,.4],[750,803,.65],[845,827,.48],[593,797,.37],[1392,682,.52]])grass(...p);
      for(let i=0;i<47;i++){
        const x=1040+rand()*573, y=905-(x-1040)*.24+rand()*220;
        const height=22+rand()*74, end=x-18+rand()*27;
        const color=i%3===0?'#fff2c0':i%3===1?'#f98626':'#ffd548';
        stroke('#65905c',2,'M'+x+' '+y+' Q'+x+' '+(y-height*.6)+' '+end+' '+(y-height));
        shape('#31715d',x,y-8,x+9,y-32,x+20,y-37);
        for(let petal=0;petal<5;petal++) {
          const a=petal*Math.PI*.4;
          oval(color,end+Math.cos(a)*5,y-height+Math.sin(a)*5,4+rand()*2);
        }
        oval('#ab482d',end,y-height,3.5);
      }
    }

    sky();
    mountains();
    sea();
    birds();
    cliff();
    cottage();
    const background = c.getImageData(0,0,page.width,page.height);
    const initialSeed = seed;
    function version(changed) {
      if (changed) c.putImageData(background,0,0);
      seed=initialSeed;
      lighthouse(changed);
      foreground();
      const image=c.getImageData(0,0,page.width,page.height);
      const bytes=image.data;
      for(let i=0;i<bytes.length;i+=4){
        const grain=(rand()+rand()-1)*21;
        bytes[i]+=grain;bytes[i+1]+=grain;bytes[i+2]+=grain;
      }
      c.putImageData(image,0,0);
      return c.getImageData(changed?0:dx,changed?0:dy,w,h);
    }
    const base=version(false), candidate=version(true);
    const edit = new Uint8Array(w*h), protect = new Uint8Array(w*h);
    for(let y=16;y<747;y++)edit.fill(255, y*w+662, y*w+993);
    return {base,candidate,edit,protect,alignment:{dx:-dx,dy:-dy,angle:0,scale:1}};
  }

  root.ImageDemo = { create };
})(globalThis);
