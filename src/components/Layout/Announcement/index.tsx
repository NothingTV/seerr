import { InformationCircleIcon } from '@heroicons/react/24/solid';
import ReactMarkdown from 'react-markdown';
import useSWR from 'swr';

const Announcement = () => {
  const { data } = useSWR<{ message: string }>('/api/v1/announcement');

  if (!data?.message) {
    return null;
  }

  return (
    <div className="mb-4 flex w-full items-start space-x-3 rounded-md border border-indigo-500 bg-indigo-500/20 p-4 text-gray-100">
      <InformationCircleIcon className="mt-0.5 h-5 w-5 flex-shrink-0" />
      <div className="min-w-0 flex-1 whitespace-pre-line break-words">
        <ReactMarkdown
          allowedElements={['p', 'a', 'strong', 'em']}
          unwrapDisallowed
          skipHtml
          components={{
            a: ({ href, children }) => (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-white"
              >
                {children}
              </a>
            ),
          }}
        >
          {data.message}
        </ReactMarkdown>
      </div>
    </div>
  );
};

export default Announcement;
