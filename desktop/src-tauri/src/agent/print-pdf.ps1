$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))
$doc = [Drawing.Printing.PrintDocument]::new()
$font = [Drawing.Font]::new("Tahoma",12)
$script:offset = 0
try {
    $doc.PrinterSettings.PrinterName = "Microsoft Print to PDF"
    if (!$doc.PrinterSettings.IsValid -or $doc.PrinterSettings.PrinterName -ne "Microsoft Print to PDF") { throw "Missing Microsoft PDF printer" }
    $doc.PrinterSettings.PrintToFile = $true
    $doc.PrinterSettings.PrintFileName = $env:VYN_PDF_OUT
    $doc.PrintController = [Drawing.Printing.StandardPrintController]::new()
    $doc.add_PrintPage({
        param($sender,$page)
        $area = [Drawing.RectangleF]::new($page.MarginBounds.X,$page.MarginBounds.Y,$page.MarginBounds.Width,$page.MarginBounds.Height)
        $text = $data.Substring($script:offset)
        $fit=0
        $lines=0
        $format = [Drawing.StringFormat]::GenericDefault
        $format.FormatFlags = [Drawing.StringFormatFlags]::LineLimit
        [void]$page.Graphics.MeasureString($text,$font,$area.Size,$format,[ref]$fit,[ref]$lines)
        if ($fit -le 0) { throw "Cannot fit text" }
        $page.Graphics.DrawString($text.Substring(0,$fit),$font,[Drawing.Brushes]::Black,$area,$format)
        $format.Dispose()
        $script:offset += $fit
        $page.HasMorePages = $script:offset -lt $data.Length
    })
    $doc.Print()
} finally {
    $font.Dispose()
    $doc.Dispose()
}
