
export {};

type Customer = {
  id: number;
  name: string;
  mobile: string | null;
  email: string | null;
  created_at: string;
  total_orders?: number;
};

type CustomerInput = {
  name: string;
  mobile: string;
  email: string;
};

type CustomerOrder = {
  id: number;
  order_number: string;
  status: string;
  total_paise: number;
  created_at: string;
};

type Printer = {
  name: string;
  displayName: string;
  description: string;
  isDefault: boolean;
  status: number;
};

type PrinterResult = {
  success: boolean;
  printers: Printer[];
  message?: string;
};

type PrintOptions = {
  deviceName: string;
  color?: boolean;
  copies?: number;
  landscape?: boolean;
};

type PrintResult = {
  success: boolean;
  message: string;
  printerName?: string;
};

type LanInfo = {
  port: number;
  token: string;
  addresses: string[];
};

declare global {
  interface Window {
    gmk: {
      appName: string;
      version: string;
      platform: string;

      getDatabaseStatus: () => Promise<{
        connected: boolean;
        databaseName?: string;
      }>;

      customers: {
        list: (search: string) => Promise<Customer[]>;

        create: (data: CustomerInput) => Promise<{
          success: boolean;
          customer: Customer;
        }>;

        update: (data: CustomerInput & { id: number }) => Promise<{
          success: boolean;
          customer: Customer;
        }>;

        history: (id: number) => Promise<CustomerOrder[]>;
      };

      orders: {
        create: (data: Record<string, unknown>) => Promise<{
          success: boolean;
          order: Record<string, unknown>;
        }>;

        list: (search: string) => Promise<unknown[]>;

        getById: (id: number) => Promise<unknown>;
      };

      documents: {
        save: (data: {
          orderId: number;
          fileName: string;
          buffer: ArrayBuffer | Uint8Array;
        }) => Promise<{
          success: boolean;
          document: unknown;
        }>;
      };

      printers: {
        list: () => Promise<PrinterResult>;

        getStatus: () => Promise<PrinterResult>;

        print: (options: PrintOptions) => Promise<PrintResult>;

        lanInfo: () => Promise<LanInfo>;
      };

      print: (options: PrintOptions) => Promise<PrintResult>;

      printerStatus: () => Promise<PrinterResult>;
    };
  }
}
