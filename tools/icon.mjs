// Give PhotosNext.exe its icon and version details.
import * as ResEdit from 'resedit';
import * as PELibrary from 'pe-library';
import fs from 'fs';
// The version stamped here is EXE_VERSION from build.sh, not the app's version: PhotosNext.exe must
// stay byte-for-byte the same between releases. Windows Smart App Control judges a program file by
// its reputation, and every changed file starts again with none, so it may be blocked.
const ver = process.env.EXE_VERSION;
if (!/^\d+\.\d+\.\d+$/.test(ver || '')) throw new Error('EXE_VERSION not set (see build.sh)');
const [a, b, c] = ver.split('.').map(Number);
const exe = process.argv[2];
const data = fs.readFileSync(exe);
const pe = PELibrary.NtExecutable.from(data, { ignoreCert: true });
const res = PELibrary.NtExecutableResource.from(pe);
const ico = ResEdit.Data.IconFile.from(fs.readFileSync(process.argv[3]));
for (const g of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)) ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, g.id, g.lang, ico.icons.map(i => i.data));
const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
vi.setFileVersion(a, b, c, 0, 1033); vi.setProductVersion(a, b, c, 0, 1033);
vi.setStringValues({ lang: 1033, codepage: 1200 }, { FileDescription: 'PhotosNext', ProductName: 'PhotosNext', CompanyName: 'PhotosNext', InternalName: 'PhotosNext', OriginalFilename: 'PhotosNext.exe', FileVersion: ver, ProductVersion: ver, LegalCopyright: '' });
vi.outputToResourceEntries(res.entries);
res.outputResource(pe);
fs.writeFileSync(exe, Buffer.from(pe.generate()));
console.log('done', fs.statSync(exe).size);
