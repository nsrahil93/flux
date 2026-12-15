// Match the cream paper, black serif F, and ink-red period used in the app.
import AppKit
let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
for size in [16,32,128,256,512] {
    for scale in [1,2] {
        let n = size * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide:n, pixelsHigh:n, bitsPerSample:8, samplesPerPixel:4, hasAlpha:true, isPlanar:false, colorSpaceName:.deviceRGB, bytesPerRow:0, bitsPerPixel:0)!
        let ctx = NSGraphicsContext(bitmapImageRep: bitmap)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = ctx
        ctx.cgContext.scaleBy(x: CGFloat(n)/1024, y: CGFloat(n)/1024)
        let rect = NSRect(x:96, y:96, width:832, height:832)
        let tile = NSBezierPath(roundedRect:rect, xRadius:181, yRadius:181)
        NSGraphicsContext.saveGraphicsState()
        let cast = NSShadow()
        cast.shadowBlurRadius = CGFloat(n)*0.017
        cast.shadowOffset = NSSize(width:0,height:-CGFloat(n)*0.009)
        cast.shadowColor = NSColor.black.withAlphaComponent(0.22)
        cast.set()
        NSColor(red:1, green:0.992, blue:0.973, alpha:1).setFill()
        tile.fill()
        NSGraphicsContext.restoreGraphicsState()
        NSColor.black.withAlphaComponent(0.08).setStroke()
        tile.lineWidth=4
        tile.stroke()
        let font = NSFont(name:"Palatino-Bold", size:740) ?? NSFont(name:"Georgia-Bold",size:740) ?? NSFont.boldSystemFont(ofSize:740)
        let line = NSAttributedString(string:"F",attributes:[.font:font,.foregroundColor:NSColor(red:0.09,green:0.086,blue:0.078,alpha:1)])
        line.draw(at: NSPoint(x:229,y:260+font.descender))
        NSColor(red:0.851,green:0.267,blue:0.169,alpha:1).setFill()
        NSBezierPath(ovalIn:NSRect(x:613,y:257,width:136,height:136)).fill()
        NSGraphicsContext.restoreGraphicsState()
        let fn = "icon_\(size)x\(size)"+(scale == 2 ? "@2x" : "")+".png"
        try bitmap.representation(using: .png, properties: [:])!.write(to: dir.appendingPathComponent(fn))
    }
}
