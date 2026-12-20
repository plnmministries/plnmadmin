import Link from "next/link";
import { Card, btnLight } from "../../ui";
import { ImportForm } from "./import-form";

export default function ImportPage() {
  return (
    <Card title="Import members from Excel" right={<Link href="/admin/app/users" className={btnLight}>Back to people</Link>}>
      <ul className="mb-4 list-disc space-y-1 pl-4 text-[12px] text-neutral-600">
        <li>Every person needs a <b>name</b> and a <b>mobile number</b>. Birthday, anniversary, baptism and joining dates are optional.</li>
        <li>Someone already in the app is not added twice: only their empty details are filled in, nothing is replaced.</li>
        <li>Nobody gets a message. A member gets into the app by tapping <b>Sign up</b> with the same mobile number, and their dates are already there.</li>
      </ul>
      <ImportForm />
    </Card>
  );
}
