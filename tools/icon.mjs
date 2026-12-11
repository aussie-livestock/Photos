// Give Gallery.exe its icon and version details.
import * as ResEdit from 'resedit';
import * as PELibrary from 'pe-library';
import fs from 'fs';
const exe = process.argv[2];
const data = fs.readFileSync(exe);
const pe = PELibrary.NtExecutable.from(data, { ignoreCert: true });
const res = PELibrary.NtExecutableResource.from(pe);
const ico = ResEdit.Data.IconFile.from(fs.readFileSync(process.argv[3]));
for (const g of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)) ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, g.id, g.lang, ico.icons.map(i => i.data));
const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
vi.setFileVersion(1, 0, 0, 0, 1033); vi.setProductVersion(1, 0, 0, 0, 1033);
vi.setStringValues({ lang: 1033, codepage: 1200 }, { FileDescription: 'Gallery', ProductName: 'Gallery', CompanyName: 'Gallery', InternalName: 'Gallery', OriginalFilename: 'Gallery.exe', FileVersion: '1.0.0', ProductVersion: '1.0.0', LegalCopyright: '' });
vi.outputToResourceEntries(res.entries);
res.outputResource(pe);
fs.writeFileSync(exe, Buffer.from(pe.generate()));
console.log('done', fs.statSync(exe).size);
