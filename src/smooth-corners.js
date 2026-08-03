registerPaint("smooth-corners", class {
    static get inputProperties() {
        return ["--smooth-corners", "--smooth-corners-shadow", "--smooth-corners-color"];
    }
    superellipse(t, e, s = 4, r) {
        Number.isNaN(s) && (s = 4), (void 0 === r || Number.isNaN(r)) && (r = s), s > 100 && (s = 100), r > 100 && (r = 100), s < 1e-11 && (s = 1e-11), r < 1e-11 && (r = 1e-11);
        const o = 2 / s, a = r ? 2 / r : o, i = 2 * Math.PI / 360;
        return Array.from({length: 360}, (s, r) => (s => {
            const r = Math.cos(s), i = Math.sin(s);
            return {x: Math.abs(r) ** o * t * Math.sign(r), y: Math.abs(i) ** a * e * Math.sign(i)}
        })(r * i))
    }
    paint(t, e, s) {
        console.log(t);
        if(s.get("--smooth-corners-shadow").length) {
            let [shadowColor, shadowOffsetX, shadowOffsetY, shadowBlur] = s.get("--smooth-corners-shadow").toString().replace(/ /g, "").split(",");
            t.shadowColor = shadowColor;
            t.shadowOffsetX = shadowOffsetX;
            t.shadowOffsetY = shadowOffsetY;
            t.shadowBlur = shadowBlur;
        }
        if(s.get("--smooth-corners-color").length){
//            t.fillStyle = s.get("--smooth-corners-color").toString();
            let gradient = t.createLinearGradient(0, 0, e.width, 0);
            gradient.addColorStop(0, 'green');
            gradient.addColorStop(.5, 'cyan');
            gradient.addColorStop(1, 'green');
            t.fillStyle = gradient;
        }else{
            t.fillStyle = "#ffffff"
        }
        let rate = 1; // 0~1
        let Yshift = e.height*(1-rate)/2;
        let Xshift = e.width*(1-rate)/2;
        const [r, o] = s.get("--smooth-corners").toString().replace(/ /g, "").split(","), a = e.width*rate / 2,
            i = e.height*rate/ 2, n = this.superellipse(a, i, parseFloat(r, 10), parseFloat(o, 10));
         t.setTransform(1, 0, 0, 1, a, i), t.beginPath();
        for (let e = 0; e < n.length; e++) {
            const {x: s, y: r} = n[e];
            0 === e ? t.moveTo(s+Xshift, r+Yshift) : t.lineTo(s+Xshift, r+Yshift)
        }
        
        t.closePath(), t.fill()
    }
});

registerPaint('dev-smooth-corners', class{
    static get inputProperties() {
        return ["--dev-smooth-corners-color", "--dev-smooth-corners-radius", "--dev-smooth-corners-shadow"]
    }
    // Define a custom CSS function for creating a smooth corner rectangle with shadow
    paint(ctx, geom, props) {
        // Set the fill style to the specified rectangle color
        ctx.fillStyle = props.get("--dev-smooth-corners-color");
        let radius = props.get("--dev-smooth-corners-radius");
        let [shadowColor, shadowOffsetX, shadowOffsetY, shadowBlur] = props.get("--dev-smooth-corners-shadow").toString().replace(/ /g, "").split(",");
        console.log({radius,shadowBlur,shadowColor,shadowOffsetX,shadowOffsetY});
        console.log(ctx);
    // Create a rounded rectangle path using the given dimensions and radius
    ctx.beginPath();
    ctx.moveTo(geom.x + radius, geom.y);
    ctx.lineTo(geom.x + geom.width - radius, geom.y);
    ctx.quadraticCurveTo(geom.x + geom.width, geom.y, geom.x + geom.width, geom.y + radius);
    ctx.lineTo(geom.x + geom.width, geom.y + geom.height - radius);
    ctx.quadraticCurveTo(geom.x + geom.width, geom.y + geom.height, geom.x + geom.width - radius, geom.y + geom.height);
    ctx.lineTo(geom.x + radius, geom.y + geom.height);
    ctx.quadraticCurveTo(geom.x, geom.y + geom.height, geom.x, geom.y + geom.height - radius);
    ctx.lineTo(geom.x, geom.y + radius);
    ctx.quadraticCurveTo(geom.x, geom.y, geom.x + radius, geom.y);
    ctx.closePath();

    // Fill the path with the specified color
    ctx.fill();

    // Set the shadow style using the given shadow color and offset
    ctx.shadowColor = shadowColor;
    ctx.shadowOffsetX = shadowOffsetX;
    ctx.shadowOffsetY = shadowOffsetY;
    ctx.shadowBlur = shadowBlur;

    // Draw the path again to create the shadow effect
    ctx.fill();
    }
});

