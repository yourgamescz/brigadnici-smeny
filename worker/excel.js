// Uncompressed ZIP for a small Open XML workbook, no external service or dependencies.
function workbookZip(files) {
  const little=(n,len=2)=>Array.from({length:len},(_,i)=>(n>>>(8*i))&255);
  const u32=n=>little(n,4);
  const parts=[],directory=[];
  let offset=0;
  for(const [path,xml] of Object.entries(files)) {
    const name=encoder.encode(path), bytes=encoder.encode(xml);
    let crc=-1;
    for(const byte of bytes) {
      crc^=byte;
      for(let k=0;k<8;k++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    const meta=[...little(20),0,0,0,0,0,0,33,0,...u32(~crc),...u32(bytes.length),...u32(bytes.length),...little(name.length),0,0];
    const local=Uint8Array.from([...u32(0x04034b50),...meta,...name]);
    parts.push(local,bytes);
    directory.push(...u32(0x02014b50),...little(20),...meta,...Array(10).fill(0),...u32(offset),...name);
    offset+=local.length+bytes.length;
  }
  const count=little(Object.keys(files).length);
  parts.push(Uint8Array.from([...directory,...u32(0x06054b50),0,0,0,0,...count,...count,...u32(directory.length),...u32(offset),0,0]));
  const output=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));
  let pos=0;
  for(const part of parts){output.set(part,pos);pos+=part.length;}
  return output;
}
function excelReport(report,month,closed) {
  const ns="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const relationships=links=>`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links.map(([kind,path],i)=>`<Relationship Id="rId${i+1}" Type="${rel}/${kind}" Target="${path}"/>`).join("")}</Relationships>`;
  const monthName="Leden Únor Březen Duben Květen Červen Červenec Srpen Září Říjen Listopad Prosinec".split(" ")[Number(month.slice(5))-1];
  const year=month.slice(0,4);
  const ascii=monthName.normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  const version=closed?.version||1;
  const exportDate=new Date((closed?.at??nowSeconds())*1000).toISOString().slice(0,10);
  const status=closed?"Uzavřený výkaz · revize "+version+" · "+exportDate:"Předběžný výkaz · "+exportDate;
  const xml=s=>s.replace(/[\x00-\x1f\ufffe\uffff]/g," ").replace(/_x([0-9a-f]{4})_/gi,"_x005F_x$1_").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  const label=(ref,s,style)=>`<c r="${ref}" s="${style}" t="inlineStr"><is><t>${xml(s)}</t></is></c>`;
  const row=(i,body)=>`<row r="${i}" ht="23" customHeight="1">${body}</row>`;
  const last=4+report.rows.length;
  const sum=report.rows.reduce((n,r)=>n+r.approved,0);
  const table=[
    row(1,label("A1","YourGames · "+monthName+" "+year,1)),
    row(2,label("A2",status,2)),
    row(3,label("A3","Jméno a příjmení",3)+label("B3","Schválené hodiny",3)),
    ...report.rows.map((r,i)=>row(i+4,label("A"+(i+4),r.name,0)+`<c r="B${i+4}" s="4"><v>${r.approved/60}</v></c>`)),
    row(last,label("A"+last,"Celkem",3)+`<c r="B${last}" s="5">${last>4?`<f>SUM(B4:B${last-1})</f>`:""}<v>${sum/60}</v></c>`)
  ].join("");
  const xf=(font,fill,number=0)=>`<xf xfId="0" fontId="${font}" fillId="${fill}" borderId="0" numFmtId="${number}" applyFont="1" applyFill="1" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center" horizontal="${number?"right":"left"}" indent="1" shrinkToFit="1"/></xf>`;
  const files={
    "[Content_Types].xml":`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[["workbook","sheet.main"],["styles","styles"],["worksheets/sheet1","worksheet"]].map(([path,type])=>`<Override PartName="/xl/${path}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`).join("")}</Types>`,
    "_rels/.rels":relationships([["officeDocument","xl/workbook.xml"]]),
    "xl/workbook.xml":`<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="Hodiny" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":relationships([["worksheet","worksheets/sheet1.xml"],["styles","styles.xml"]]),
    "xl/styles.xml":`<styleSheet xmlns="${ns}"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0#"/></numFmts>
    <fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FFFFFFFF"/></font><font><b/><sz val="11"/></font></fonts>
    <fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF24272A"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD7F0AB"/></patternFill></fill></fills>
    <borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="6">${xf(0,0)}${xf(1,2)}${xf(2,0)}${xf(2,3)}${xf(0,0,164)}${xf(2,3,164)}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    "xl/worksheets/sheet1.xml":`<worksheet xmlns="${ns}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:B${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="43" customWidth="1"/><col min="2" max="2" width="25" customWidth="1"/></cols><sheetData>${table}</sheetData><mergeCells count="2"><mergeCell ref="A1:B1"/><mergeCell ref="A2:B2"/></mergeCells><pageSetup paperSize="9" fitToWidth="1" fitToHeight="0"/></worksheet>`
  };
  return new Response(workbookZip(files),{headers:{...headers,"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","Content-Disposition":`attachment; filename="YourGames_${ascii}_${year}${closed?"_revize-"+version+"_"+exportDate:"_predbezny"}.xlsx"`}});
}
