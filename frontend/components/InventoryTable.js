export default function InventoryTable({ data }) {
  return (
    <div className="premium-card overflow-hidden">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-left text-[#64748B]">
            <th className="px-5 py-3 font-medium">File Name</th>
            <th className="px-5 py-3 font-medium">Category</th>
            <th className="px-5 py-3 font-medium">Folder</th>
            <th className="px-5 py-3 font-medium">Last Modified</th>
            <th className="px-5 py-3 font-medium">Size</th>
            <th className="px-5 py-3 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {data.map((item) => (
            <tr key={item.fileId} className="border-b border-[#F1F5F9] hover:bg-[#FAFAFF] transition-colors">
              <td className="px-5 py-3">
                <a href={item.driveLink} target="_blank" rel="noreferrer" className="text-[#7C3AED] hover:underline font-medium">
                  {item.fileName}
                </a>
              </td>
              <td className="px-5 py-3">{item.category}</td>
              <td className="px-5 py-3 text-[#64748B]">{item.folder}</td>
              <td className="px-5 py-3 text-[#64748B]">{item.lastModified}</td>
              <td className="px-5 py-3 text-[#64748B]">{item.size}</td>
              <td className="px-5 py-3">
                <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-[#F3E8FF] text-[#7C3AED]">
                  {item.status}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}