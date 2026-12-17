$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$utf = [Text.UTF8Encoding]::new($false)
$stream = [IO.MemoryStream]::new()
$word = $request.format -eq 'docx'
$ns = 'http://schemas.openxmlformats.org/'
$rels = $ns + 'officeDocument/2006/relationships'
$main = if ($word) { 'word/document.xml' } else { 'xl/workbook.xml' }
$sheet = 'xl/worksheets/sheet1.xml'
function Put($name,$data) {
    $writer = [IO.StreamWriter]::new($zip.CreateEntry($name).Open(),$utf)
    try { $writer.Write($data) } finally { $writer.Dispose() }
}
function XmlPart($name) {
    $entry = $zip.GetEntry($name)
    if (!$entry) { throw "Missing document part $name" }
    if ($entry.Length -gt 8388608) { throw 'Document part too large' }
    $settings = [Xml.XmlReaderSettings]::new()
    $settings.MaxCharactersInDocument = 8388608
    $settings.DtdProcessing = 'Prohibit'
    $settings.CloseInput = $true
    $reader = [Xml.XmlReader]::Create($entry.Open(),$settings)
    $doc = [Xml.XmlDocument]::new()
    $doc.XmlResolver = $null
    try { $doc.Load($reader) } finally { $reader.Dispose() }
    return $doc
}
function Escape($text) { [Security.SecurityElement]::Escape([Xml.XmlConvert]::VerifyXmlChars($text)) }
if ($request.read) {
    $stream = [IO.MemoryStream]::new([Convert]::FromBase64String($request.data))
    $zip = [IO.Compression.ZipArchive]::new($stream,'Read')
    $out = [Text.StringBuilder]::new()
    if ($word) {
        foreach ($p in (XmlPart $main).GetElementsByTagName('p',($ns+'wordprocessingml/2006/main'))) {
            [void]$out.AppendLine($p.InnerText)
        }
    } else {
        $strings = @()
        if ($zip.GetEntry('xl/sharedStrings.xml')) {
            $strings = @((XmlPart 'xl/sharedStrings.xml').DocumentElement.ChildNodes | ForEach-Object { $_.InnerText })
        }
        foreach ($row in (XmlPart $sheet).GetElementsByTagName('row',($ns+'spreadsheetml/2006/main'))) {
            $values = foreach ($cell in $row.ChildNodes) {
                if ($cell.t -eq 's') { $strings[[int]$cell.v] }
                elseif ($cell.t -eq 'inlineStr') { $cell.InnerText }
                else { [string]$cell.v }
            }
            [void]$out.AppendLine(($values -join "`t"))
            if ($out.Length -gt 4194304) { throw 'Too much extracted text' }
        }
    }
    $zip.Dispose()
    $bytes = $utf.GetBytes($out.ToString())
} else {
    $zip = [IO.Compression.ZipArchive]::new($stream,'Create',$true)
    $type = 'application/vnd.openxmlformats-officedocument.'
    $manifest = '<Types xmlns="'+$ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    $relationship = '<Relationships xmlns="'+$ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+$rels
    Put '_rels/.rels' ($relationship+'/officeDocument" Target="'+$main+'"/></Relationships>')
    $body = [Text.StringBuilder]::new()
    if ($word) {
        $manifest += '<Override PartName="/word/document.xml" ContentType="'+$type+'wordprocessingml.document.main+xml"/>'
        foreach ($line in ($request.data -split "\r?\n")) {
            [void]$body.Append('<w:p><w:r><w:t xml:space="preserve">'+(Escape $line)+'</w:t></w:r></w:p>')
        }
        Put $main ('<w:document xmlns:w="'+$ns+'wordprocessingml/2006/main"><w:body>'+$body.ToString()+'</w:body></w:document>')
    } else {
        $manifest += '<Override PartName="/xl/workbook.xml" ContentType="'+$type+'spreadsheetml.sheet.main+xml"/><Override PartName="/'+$sheet+'" ContentType="'+$type+'spreadsheetml.worksheet+xml"/>'
        $xmlns = ' xmlns="'+$ns+'spreadsheetml/2006/main"'
        Put $main ('<workbook'+$xmlns+' xmlns:r="'+$rels+'"><sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>')
        Put 'xl/_rels/workbook.xml.rels' ($relationship+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
        foreach ($line in ($request.data -split "\r?\n")) {
            [void]$body.Append('<row>')
            foreach ($value in ($line -split "`t")) {
                [void]$body.Append('<c t="inlineStr"><is><t xml:space="preserve">'+(Escape $value)+'</t></is></c>')
            }
            [void]$body.Append('</row>')
        }
        Put $sheet ('<worksheet'+$xmlns+'><sheetData>'+$body.ToString()+'</sheetData></worksheet>')
    }
    Put '[Content_Types].xml' ($manifest+'</Types>')
    $zip.Dispose()
    $bytes = $stream.ToArray()
}
[Console]::OpenStandardOutput().Write($bytes,0,$bytes.Length)
